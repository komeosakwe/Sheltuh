-- Age restriction and sections (owner request, Dec 2026; docs/architecture.md,
-- "Age restriction and sections"): two optional event fields for the event
-- page.
--
--   * public.events.age_restriction: text, null when there is none; check
--     events_age_restriction_check: one of 'all_ages', '15_plus', '16_plus',
--     '18_plus' (lib/age-restriction.ts AGE_RESTRICTIONS). Public, like the
--     description. private.age_restriction_rank orders them (0 for none and
--     all ages, then the minimum age): once an event has orders that are paid
--     or can still be paid (private.event_has_payable_orders), an edit may only
--     relax it, never make it stricter ('age_restriction_tightened', nothing
--     written), the refund policy's rule (20261109000100_event_refund_policy.sql).
--     lib/age-restriction.ts ageRestrictionTightens is the same rule.
--   * public.events.sections: jsonb, null when there are none; check
--     events_sections_check (private.event_sections_ok) holds what the API
--     stores (lib/event-sections.ts validateEventSections, parsed by
--     lib/server/event-input.ts parseEventSections), whatever is sent: an
--     ordered array of 1 to 6 objects, at most one each of
--       {type: 'links', items: 1-5 {label (1-40), url}},
--       {type: 'lineup', items: 1-30 {name (1-60), detail? (1-60)}},
--       {type: 'playlist', url}
--     and at most three {type: 'custom', title (1-40), body (1-2000)}, with
--     exactly those keys. Each short text passes
--     private.before_you_go_text_ok (20261204000000_event_before_you_go.sql:
--     one line, trimmed, no double spaces, no control, invisible or
--     text-direction characters); a body (private.event_section_body_ok) is
--     lines that each pass it, joined by "\n", at most one empty line in a
--     row and none first or last. Every URL passes
--     private.external_ticket_url_ok (the ticket link's rules: https, a public
--     DNS host, no credentials, port or link shortener); a playlist's host is
--     also Spotify, Apple Music, SoundCloud or YouTube
--     (private.event_playlist_url_ok; lib/event-sections.ts PLAYLIST_HOSTS).
--     The API also refuses email addresses everywhere, web addresses in the
--     short texts, and, on a Sheltüh-ticketed event, links to a ticketing
--     site: those rules are the app's (like "Before you go"'s), not the
--     database's. An empty array is stored as null, never kept. Not in the
--     feed's reads (the API reads it for single events only).
--   * The helpers are immutable SQL functions (a check can't hold a
--     subquery), structural only: tightening them later would make an update
--     of a stored row that no longer passes fail, so change them only with a
--     migration that checks the stored rows first.
--   * private.create_event_draft, edit_event_draft and admin_edit_event read
--     p_fields' ageRestriction (text) and sections (jsonb): create stores them
--     (absent or null: null); both edits keep the stored values when a key
--     isn't sent (a caller from before this migration) and clear them with an
--     explicit null ([] too for sections). Both edits refuse a stricter age
--     restriction on an event with payable orders before writing anything.
--     admin_edit_event compares and logs both with the event's other fields
--     (changes.ageRestriction, changes.sections in its 'edited' entry). Each
--     is redefined from its latest definition (all three from
--     20261208000000_ticket_note_last_entry.sql), everything else unchanged.
--
-- No index: nothing filters or sorts on them.
--
-- Access model as everywhere else: no new table; RLS stays on; the columns
-- have no grants of their own; every new or redefined function pins its
-- search_path, isn't security definer and has execute revoked from PUBLIC,
-- anon and authenticated.
--
-- Additive. The columns have no default (no table rewrite); validating the
-- checks scans public.events once under the ALTER's lock (every row is null).
-- Apply it before the app that reads the columns deploys (event reads select
-- them). The previous app keeps working against it: it never sends the keys,
-- so its creates store null and its edits keep the stored values. Not
-- destructive. Reversible: restore create_event_draft, edit_event_draft and
-- admin_edit_event from 20261208000000_ticket_note_last_entry.sql, then drop
-- the two constraints and the two columns (which loses what organisers wrote;
-- deploy an app that doesn't select them first) and the functions
-- private.age_restriction_rank, event_sections_ok, event_section_ok,
-- event_section_body_ok, event_playlist_url_ok and event_sections_of.

-- ---------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------

-- The minimum age an age restriction sets: 0 for none or all ages. A higher rank is stricter.
create function private.age_restriction_rank(p_code text) returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_code when '15_plus' then 15 when '16_plus' then 16 when '18_plus' then 18 else 0 end;
$$;

-- A custom section's body: 1 to p_max characters, lines joined by "\n", each line empty (a paragraph break: at
-- most one in a row, never first or last) or passing private.before_you_go_text_ok.
create function private.event_section_body_ok(p_text text, p_max integer) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text is not null
     and char_length(p_text) between 1 and p_max
     and strpos(p_text, E'\n\n\n') = 0
     and left(p_text, 1) <> E'\n'
     and right(p_text, 1) <> E'\n'
     and not exists (
       select 1
         from regexp_split_to_table(p_text, E'\n') as l (line)
        where l.line <> '' and not private.before_you_go_text_ok(l.line, p_max));
$$;

-- A playlist's site: Spotify, Apple Music, SoundCloud or YouTube (the host or a subdomain of one). The link
-- itself must also pass private.external_ticket_url_ok, so the host is a plain DNS name.
create function private.event_playlist_url_ok(p_url text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(substring(p_url from '^https://([^/?#]+)')
                  ~ '(^|\.)(spotify\.com|music\.apple\.com|soundcloud\.com|youtube\.com|youtu\.be)$', false);
$$;

-- One section. Nested CASEs guard each step, so jsonb_object_keys only ever sees an object and
-- jsonb_array_elements an array.
create function private.event_section_ok(p_section jsonb) returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_section) <> 'object' then false
    when p_section ->> 'type' = 'links' then case
      when (select array_agg(k order by k) from jsonb_object_keys(p_section) as t (k)) is distinct from array['items', 'type'] then false
      when jsonb_typeof(p_section -> 'items') <> 'array' then false
      when jsonb_array_length(p_section -> 'items') not between 1 and 5 then false
      else not exists (
        select 1 from jsonb_array_elements(p_section -> 'items') as x (item)
         where case
                 when jsonb_typeof(x.item) <> 'object' then true
                 when (select array_agg(k order by k) from jsonb_object_keys(x.item) as t (k)) is distinct from array['label', 'url'] then true
                 when jsonb_typeof(x.item -> 'label') is distinct from 'string'
                   or jsonb_typeof(x.item -> 'url') is distinct from 'string' then true
                 else not (private.before_you_go_text_ok(x.item ->> 'label', 40)
                           and private.external_ticket_url_ok(x.item ->> 'url'))
               end)
      end
    when p_section ->> 'type' = 'lineup' then case
      when (select array_agg(k order by k) from jsonb_object_keys(p_section) as t (k)) is distinct from array['items', 'type'] then false
      when jsonb_typeof(p_section -> 'items') <> 'array' then false
      when jsonb_array_length(p_section -> 'items') not between 1 and 30 then false
      else not exists (
        select 1 from jsonb_array_elements(p_section -> 'items') as x (item)
         where case
                 when jsonb_typeof(x.item) <> 'object' then true
                 when (select array_agg(k order by k) from jsonb_object_keys(x.item) as t (k))
                      not in (array['name'], array['detail', 'name']) then true
                 when jsonb_typeof(x.item -> 'name') is distinct from 'string' then true
                 when x.item ? 'detail' and jsonb_typeof(x.item -> 'detail') is distinct from 'string' then true
                 else not (private.before_you_go_text_ok(x.item ->> 'name', 60)
                           and (not x.item ? 'detail' or private.before_you_go_text_ok(x.item ->> 'detail', 60)))
               end)
      end
    when p_section ->> 'type' = 'playlist' then case
      when (select array_agg(k order by k) from jsonb_object_keys(p_section) as t (k)) is distinct from array['type', 'url'] then false
      when jsonb_typeof(p_section -> 'url') is distinct from 'string' then false
      else private.external_ticket_url_ok(p_section ->> 'url') and private.event_playlist_url_ok(p_section ->> 'url')
      end
    when p_section ->> 'type' = 'custom' then case
      when (select array_agg(k order by k) from jsonb_object_keys(p_section) as t (k)) is distinct from array['body', 'title', 'type'] then false
      when jsonb_typeof(p_section -> 'title') is distinct from 'string'
        or jsonb_typeof(p_section -> 'body') is distinct from 'string' then false
      else private.before_you_go_text_ok(p_section ->> 'title', 40)
       and private.event_section_body_ok(p_section ->> 'body', 2000)
      end
    else false
  end;
$$;

-- The column's value: null, or an array of 1 to 6 sections, at most one links, lineup and playlist section and
-- at most three custom ones.
create function private.event_sections_ok(p_sections jsonb) returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_sections is null then true
    when jsonb_typeof(p_sections) <> 'array' then false
    when jsonb_array_length(p_sections) not between 1 and 6 then false
    when exists (
      select 1 from jsonb_array_elements(p_sections) as s (section)
       group by s.section ->> 'type'
      having count(*) > case when s.section ->> 'type' = 'custom' then 3 else 1 end) then false
    else not exists (
      select 1 from jsonb_array_elements(p_sections) as s (section) where not private.event_section_ok(s.section))
  end;
$$;

-- p_fields' sections as stored: JSON null and [] are SQL null (a clear); the key's absence is the caller's to
-- check (p_fields ? 'sections').
create function private.event_sections_of(p_fields jsonb) returns jsonb
language sql
immutable
set search_path = ''
as $$
  select nullif(nullif(p_fields -> 'sections', 'null'::jsonb), '[]'::jsonb);
$$;

alter table public.events
  add column age_restriction text,
  add column sections jsonb,
  add constraint events_age_restriction_check
    check (age_restriction is null or age_restriction in ('all_ages', '15_plus', '16_plus', '18_plus')),
  add constraint events_sections_check check (private.event_sections_ok(sections));

comment on column public.events.age_restriction is
  'all_ages, 15_plus, 16_plus or 18_plus; null for none. Once the event has payable orders, it can only be relaxed.';
comment on column public.events.sections is
  'The event page''s optional sections, in order: at most one links, lineup and playlist section and three custom ones; null for none.';

-- ---------------------------------------------------------------------------
-- Creating, the organiser's edit and an admin's edit
-- ---------------------------------------------------------------------------

-- As in 20261208000000_ticket_note_last_entry.sql, plus ageRestriction and sections (absent or null: null; [] too
-- for sections).
create or replace function private.create_event_draft(
  p_organiser_id uuid, p_slug text, p_fields jsonb, p_ticket_types jsonb
) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_mode text := coalesce(p_fields ->> 'ticketingMode', 'sheltuh');
  v_free boolean := coalesce((p_fields ->> 'externalFree')::boolean, false);
begin
  insert into public.events
    (organiser_id, slug, title, description, category, venue_name, venue_address, suburb, starts_at, ends_at,
     ticketing_mode, external_ticket_url, external_free, is_free, refund_policy, refund_days, state, time_zone,
     location_source, venue_place_id, venue_lat, venue_lng, external_price_from_cents, before_you_go,
     ticket_note, last_entry_at, age_restriction, sections)
  values (
    p_organiser_id,
    p_slug,
    p_fields ->> 'title',
    p_fields ->> 'description',
    (p_fields ->> 'category')::public.event_category,
    p_fields ->> 'venueName',
    p_fields ->> 'venueAddress',
    p_fields ->> 'suburb',
    (p_fields ->> 'startsAt')::timestamptz,
    (p_fields ->> 'endsAt')::timestamptz,
    v_mode,
    p_fields ->> 'externalTicketUrl',
    v_free,
    v_mode = 'external' and v_free,
    coalesce(p_fields ->> 'refundPolicy', 'no_change_of_mind'),
    (p_fields ->> 'refundDays')::integer,
    coalesce(p_fields ->> 'state', 'VIC'),
    coalesce(p_fields ->> 'timeZone', 'Australia/Melbourne'),
    coalesce(p_fields ->> 'locationSource', 'legacy'),
    p_fields ->> 'placeId',
    (p_fields ->> 'pinLat')::double precision,
    (p_fields ->> 'pinLng')::double precision,
    case when v_mode = 'external' and not v_free then (p_fields ->> 'externalPriceFromCents')::integer end,
    private.before_you_go_of(p_fields),
    nullif(p_fields ->> 'ticketNote', ''),
    (p_fields ->> 'lastEntryAt')::timestamptz,
    p_fields ->> 'ageRestriction',
    private.event_sections_of(p_fields)
  )
  returning id into v_id;

  perform private.replace_ticket_types(v_id, p_ticket_types);
  return v_id;
end;
$$;

-- As in 20261208000000_ticket_note_last_entry.sql, plus ageRestriction and sections: sent, as sent (null
-- clears it; [] too for sections); not sent, kept. A stricter age restriction (private.age_restriction_rank)
-- on an event with orders that are paid or can still be paid (private.event_has_payable_orders) is
-- 'age_restriction_tightened', nothing written, as the refund policy's tightening is.
create or replace function private.edit_event_draft(
  p_event_id uuid, p_organiser_id uuid, p_fields jsonb, p_ticket_types jsonb
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_mode text := coalesce(p_fields ->> 'ticketingMode', 'sheltuh');
  v_url text := p_fields ->> 'externalTicketUrl';
  v_free boolean := coalesce((p_fields ->> 'externalFree')::boolean, false);
  v_refund_policy text;
  v_refund_days integer;
  v_location_sent boolean := p_fields ? 'locationSource';
  v_price integer;
  v_age text;
begin
  select e.status, e.ticketing_mode, e.external_ticket_url, e.refund_policy, e.refund_days, e.state, e.time_zone,
         e.location_source, e.venue_place_id, e.venue_lat, e.venue_lng, e.external_price_from_cents, e.before_you_go,
         e.ticket_note, e.last_entry_at, e.age_restriction, e.sections
    into v_event
    from public.events e
   where e.id = p_event_id and e.organiser_id = p_organiser_id
     for no key update;
  if not found then
    return 'not_found';
  end if;
  if v_event.status not in ('draft', 'rejected') then
    return 'not_editable';
  end if;
  if (v_event.ticketing_mode is distinct from v_mode or v_event.external_ticket_url is distinct from v_url)
     and exists (select 1 from public.event_moderation_log l where l.event_id = p_event_id and l.action = 'approved') then
    return 'ticketing_frozen';
  end if;

  if p_fields ? 'refundPolicy' then
    v_refund_policy := p_fields ->> 'refundPolicy';
    v_refund_days := (p_fields ->> 'refundDays')::integer;
  else
    v_refund_policy := v_event.refund_policy;
    v_refund_days := v_event.refund_days;
  end if;
  if private.refund_policy_tightens(v_event.refund_policy, v_event.refund_days, v_refund_policy, v_refund_days)
     and private.event_has_payable_orders(p_event_id) then
    return 'refund_policy_tightened';
  end if;

  v_age := case when p_fields ? 'ageRestriction' then p_fields ->> 'ageRestriction' else v_event.age_restriction end;
  if private.age_restriction_rank(v_age) > private.age_restriction_rank(v_event.age_restriction)
     and private.event_has_payable_orders(p_event_id) then
    return 'age_restriction_tightened';
  end if;

  -- The price is the organiser's, for a paid external event only. Sent: as sent (null clears it); not sent
  -- (a caller from before this migration): kept.
  v_price := case when v_mode <> 'external' or v_free then null
                  when p_fields ? 'externalPriceFromCents' then (p_fields ->> 'externalPriceFromCents')::integer
                  else v_event.external_price_from_cents end;

  if v_mode = 'external' then
    perform private.clear_seat_map(p_event_id);
    perform private.replace_ticket_types(p_event_id, '[]'::jsonb);
  end if;

  update public.events set
    title = p_fields ->> 'title',
    description = p_fields ->> 'description',
    category = (p_fields ->> 'category')::public.event_category,
    venue_name = p_fields ->> 'venueName',
    venue_address = p_fields ->> 'venueAddress',
    suburb = p_fields ->> 'suburb',
    starts_at = (p_fields ->> 'startsAt')::timestamptz,
    ends_at = (p_fields ->> 'endsAt')::timestamptz,
    ticketing_mode = v_mode,
    external_ticket_url = v_url,
    external_free = v_free,
    external_price_from_cents = v_price,
    is_free = case when v_mode = 'external' then v_free else is_free end,
    refund_policy = v_refund_policy,
    refund_days = v_refund_days,
    state = coalesce(p_fields ->> 'state', v_event.state),
    time_zone = coalesce(p_fields ->> 'timeZone', v_event.time_zone),
    location_source = case when v_location_sent then p_fields ->> 'locationSource' else v_event.location_source end,
    venue_place_id = case when v_location_sent then p_fields ->> 'placeId' else v_event.venue_place_id end,
    venue_lat = case when v_location_sent then (p_fields ->> 'pinLat')::double precision else v_event.venue_lat end,
    venue_lng = case when v_location_sent then (p_fields ->> 'pinLng')::double precision else v_event.venue_lng end,
    before_you_go = case when p_fields ? 'beforeYouGo' then private.before_you_go_of(p_fields) else v_event.before_you_go end,
    ticket_note = case when p_fields ? 'ticketNote' then nullif(p_fields ->> 'ticketNote', '') else v_event.ticket_note end,
    last_entry_at = case
      when p_fields ? 'lastEntryAt' then (p_fields ->> 'lastEntryAt')::timestamptz
      when v_event.last_entry_at >= (p_fields ->> 'startsAt')::timestamptz
       and v_event.last_entry_at < (p_fields ->> 'endsAt')::timestamptz then v_event.last_entry_at
    end,
    age_restriction = v_age,
    sections = case when p_fields ? 'sections' then private.event_sections_of(p_fields) else v_event.sections end
  where id = p_event_id;

  if v_mode <> 'external' then
    perform private.replace_ticket_types(p_event_id, p_ticket_types);
  end if;
  return 'updated';
end;
$$;

-- As in 20261208000000_ticket_note_last_entry.sql, plus ageRestriction and sections: compared, logged (old and
-- new: changes.ageRestriction, changes.sections) and written with the other fields; not sent, the stored values
-- (so no change is seen). A stricter age restriction on an event with payable orders is
-- 'age_restriction_tightened', decided with the other refusals before anything is written.
create or replace function private.admin_edit_event(
  p_event_id uuid, p_admin_id uuid, p_expected_updated_at timestamptz,
  p_fields jsonb, p_ticket_types jsonb, p_publish boolean, p_reason text
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_organiser_id uuid;
  v_org record;
  v_event record;
  v_mode text := coalesce(p_fields ->> 'ticketingMode', 'sheltuh');
  v_url text := p_fields ->> 'externalTicketUrl';
  v_free boolean := coalesce((p_fields ->> 'externalFree')::boolean, false);
  v_refund_policy text;
  v_refund_days integer;
  v_state text;
  v_time_zone text;
  v_location_source text;
  v_place_id text;
  v_pin_lat double precision;
  v_pin_lng double precision;
  v_price integer;
  v_before_you_go jsonb;
  v_ticket_note text;
  v_last_entry timestamptz;
  v_age text;
  v_sections jsonb;
  v_ticketing_changed boolean;
  v_publish boolean;
  v_old jsonb;
  v_new jsonb;
  v_details jsonb;
  v_ticketing_result text;
begin
  select e.organiser_id into v_organiser_id from public.events e where e.id = p_event_id;
  if not found then
    return 'not_found';
  end if;
  -- Organiser (share), then event, as event approval and suspend_organiser.
  select o.status, o.owner_user_id into v_org from public.organisers o where o.id = v_organiser_id for share;
  select e.* into v_event from public.events e where e.id = p_event_id for no key update;
  if not found then
    return 'not_found';
  end if;
  if date_trunc('milliseconds', v_event.updated_at) is distinct from date_trunc('milliseconds', p_expected_updated_at)
     or v_event.organiser_id <> v_organiser_id then
    return 'stale';
  end if;

  if p_fields ? 'refundPolicy' then
    v_refund_policy := p_fields ->> 'refundPolicy';
    v_refund_days := (p_fields ->> 'refundDays')::integer;
  else
    v_refund_policy := v_event.refund_policy;
    v_refund_days := v_event.refund_days;
  end if;
  v_state := coalesce(p_fields ->> 'state', v_event.state);
  v_time_zone := coalesce(p_fields ->> 'timeZone', v_event.time_zone);
  if p_fields ? 'locationSource' then
    v_location_source := p_fields ->> 'locationSource';
    v_place_id := p_fields ->> 'placeId';
    v_pin_lat := (p_fields ->> 'pinLat')::double precision;
    v_pin_lng := (p_fields ->> 'pinLng')::double precision;
  else
    v_location_source := v_event.location_source;
    v_place_id := v_event.venue_place_id;
    v_pin_lat := v_event.venue_lat;
    v_pin_lng := v_event.venue_lng;
  end if;

  -- As edit_event_draft reads it: only for a paid external event; kept when not sent.
  v_price := case when v_mode <> 'external' or v_free then null
                  when p_fields ? 'externalPriceFromCents' then (p_fields ->> 'externalPriceFromCents')::integer
                  else v_event.external_price_from_cents end;
  -- As edit_event_draft reads it: sent, as sent (null or [] clears it); not sent, kept.
  v_before_you_go := case when p_fields ? 'beforeYouGo' then private.before_you_go_of(p_fields) else v_event.before_you_go end;
  -- As edit_event_draft reads them: sent, as sent (null clears it); not sent, kept, unless the new times no
  -- longer hold the stored last entry.
  v_ticket_note := case when p_fields ? 'ticketNote' then nullif(p_fields ->> 'ticketNote', '') else v_event.ticket_note end;
  v_last_entry := case
    when p_fields ? 'lastEntryAt' then (p_fields ->> 'lastEntryAt')::timestamptz
    when v_event.last_entry_at >= (p_fields ->> 'startsAt')::timestamptz
     and v_event.last_entry_at < (p_fields ->> 'endsAt')::timestamptz then v_event.last_entry_at
  end;
  -- As edit_event_draft reads them: sent, as sent (null clears it; [] too for sections); not sent, kept.
  v_age := case when p_fields ? 'ageRestriction' then p_fields ->> 'ageRestriction' else v_event.age_restriction end;
  v_sections := case when p_fields ? 'sections' then private.event_sections_of(p_fields) else v_event.sections end;

  v_ticketing_changed := v_event.ticketing_mode is distinct from v_mode
    or v_event.external_ticket_url is distinct from v_url
    or v_event.external_free is distinct from v_free
    or v_event.external_price_from_cents is distinct from v_price;
  v_publish := coalesce(p_publish, false) and v_event.status <> 'published';

  -- Every other field, old and new, in the API's names. Ticket types in the
  -- request's shape (an empty description left out; opensAfterPrevious and
  -- admits only when set), in display order.
  v_old := jsonb_build_object(
    'title', v_event.title,
    'description', v_event.description,
    'category', v_event.category::text,
    'venueName', v_event.venue_name,
    'venueAddress', v_event.venue_address,
    'suburb', v_event.suburb,
    'state', v_event.state,
    'timeZone', v_event.time_zone,
    'location', private.event_location_json(v_event.location_source, v_event.venue_place_id,
                                            v_event.venue_lat, v_event.venue_lng),
    'startsAt', v_event.starts_at,
    'endsAt', v_event.ends_at,
    'refundPolicy', v_event.refund_policy,
    'refundDays', v_event.refund_days,
    'beforeYouGo', v_event.before_you_go,
    'ticketNote', v_event.ticket_note,
    'lastEntryAt', v_event.last_entry_at,
    'ageRestriction', v_event.age_restriction,
    'sections', v_event.sections,
    'ticketTypes', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'id', t.id, 'name', t.name, 'description', t.description, 'priceCents', t.price_cents,
               'feePolicy', t.fee_policy::text, 'quantityAvailable', t.quantity_available,
               'opensAfterPrevious', case when t.opens_after_previous then true end,
               'admits', case when t.admits > 1 then t.admits end)) order by t.position)
        from public.ticket_types t where t.event_id = p_event_id), '[]'::jsonb));
  v_new := jsonb_build_object(
    'title', p_fields ->> 'title',
    'description', p_fields ->> 'description',
    'category', p_fields ->> 'category',
    'venueName', p_fields ->> 'venueName',
    'venueAddress', p_fields ->> 'venueAddress',
    'suburb', p_fields ->> 'suburb',
    'state', v_state,
    'timeZone', v_time_zone,
    'location', private.event_location_json(v_location_source, v_place_id, v_pin_lat, v_pin_lng),
    'startsAt', (p_fields ->> 'startsAt')::timestamptz,
    'endsAt', (p_fields ->> 'endsAt')::timestamptz,
    'refundPolicy', v_refund_policy,
    'refundDays', v_refund_days,
    'beforeYouGo', v_before_you_go,
    'ticketNote', v_ticket_note,
    'lastEntryAt', v_last_entry,
    'ageRestriction', v_age,
    'sections', v_sections,
    'ticketTypes', case when v_mode = 'external' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'id', x.e ->> 'id', 'name', x.e ->> 'name', 'description', nullif(x.e ->> 'description', ''),
               'priceCents', (x.e ->> 'priceCents')::integer, 'feePolicy', x.e ->> 'feePolicy',
               'quantityAvailable', (x.e ->> 'quantityAvailable')::integer,
               -- As replace_ticket_types stores it: absent keeps the stored value; never the first position.
               'opensAfterPrevious', case when x.ord > 1
                 and coalesce((x.e ->> 'opensAfterPrevious')::boolean, s.opens_after_previous, false) then true end,
               -- As replace_ticket_types stores it: absent keeps the stored value.
               'admits', case when coalesce((x.e ->> 'admits')::integer, s.admits, 1) > 1
                 then coalesce((x.e ->> 'admits')::integer, s.admits) end))
               order by x.ord)
        from jsonb_array_elements(p_ticket_types) with ordinality as x (e, ord)
        left join public.ticket_types s on s.event_id = p_event_id and s.id = x.e ->> 'id'), '[]'::jsonb) end);
  select coalesce(jsonb_object_agg(k, jsonb_build_object('old', v_old -> k, 'new', v_new -> k)), '{}'::jsonb)
    into v_details
    from jsonb_object_keys(v_new) k
   where (v_old -> k) is distinct from (v_new -> k);

  if v_details = '{}'::jsonb and not v_ticketing_changed and not v_publish then
    return 'unchanged';
  end if;

  -- Refusals, before anything is written.
  if v_org.owner_user_id is null and v_mode = 'sheltuh'
     and exists (select 1 from jsonb_array_elements(p_ticket_types) t where (t ->> 'priceCents')::integer > 0) then
    return 'platform_paid';
  end if;
  if v_mode = 'external' and v_event.ticketing_mode <> 'external'
     and exists (select 1 from public.orders o where o.event_id = p_event_id) then
    return 'has_orders';
  end if;
  if private.refund_policy_tightens(v_event.refund_policy, v_event.refund_days, v_refund_policy, v_refund_days)
     and private.event_has_payable_orders(p_event_id) then
    return 'refund_policy_tightened';
  end if;
  if private.age_restriction_rank(v_age) > private.age_restriction_rank(v_event.age_restriction)
     and private.event_has_payable_orders(p_event_id) then
    return 'age_restriction_tightened';
  end if;
  if (v_event.ticketing_mode is distinct from v_mode or v_event.external_ticket_url is distinct from v_url)
     and p_reason is null
     and exists (select 1 from public.event_moderation_log l where l.event_id = p_event_id and l.action = 'approved') then
    return 'reason_required';
  end if;
  if v_publish and v_org.status <> 'approved' then
    return 'organiser_not_approved';
  end if;

  -- Ticketing first: switching to external deletes the ticket types, and
  -- switching back leaves none for replace_ticket_types to add below.
  if v_ticketing_changed then
    v_ticketing_result := private.admin_set_event_ticketing(p_event_id, p_admin_id, v_mode, v_url, v_free, v_price, p_reason);
    if v_ticketing_result <> 'updated' then
      raise exception 'admin_edit_event: unexpected ticketing result %', v_ticketing_result;
    end if;
  end if;

  if v_details - 'ticketTypes' <> '{}'::jsonb then
    update public.events set
      title = p_fields ->> 'title',
      description = p_fields ->> 'description',
      category = (p_fields ->> 'category')::public.event_category,
      venue_name = p_fields ->> 'venueName',
      venue_address = p_fields ->> 'venueAddress',
      suburb = p_fields ->> 'suburb',
      starts_at = (p_fields ->> 'startsAt')::timestamptz,
      ends_at = (p_fields ->> 'endsAt')::timestamptz,
      refund_policy = v_refund_policy,
      refund_days = v_refund_days,
      state = v_state,
      time_zone = v_time_zone,
      location_source = v_location_source,
      venue_place_id = v_place_id,
      venue_lat = v_pin_lat,
      venue_lng = v_pin_lng,
      before_you_go = v_before_you_go,
      ticket_note = v_ticket_note,
      last_entry_at = v_last_entry,
      age_restriction = v_age,
      sections = v_sections
    where id = p_event_id;
  end if;
  if v_mode = 'sheltuh' and v_details ? 'ticketTypes' then
    perform private.replace_ticket_types(p_event_id, p_ticket_types);
  end if;

  if v_details <> '{}'::jsonb then
    insert into public.event_moderation_log (event_id, action, actor_id, reason, details)
    values (p_event_id, 'edited', p_admin_id, p_reason, v_details);
  end if;

  if v_publish then
    if not private.transition_event(p_event_id, array['draft', 'pending_review', 'rejected']::public.event_status[],
                                    'published', 'approved', p_admin_id) then
      raise exception 'admin_edit_event: the event could not be published';
    end if;
  end if;
  return 'updated';
end;
$$;

revoke all on function private.age_restriction_rank(text) from public, anon, authenticated;
revoke all on function private.event_section_body_ok(text, integer) from public, anon, authenticated;
revoke all on function private.event_playlist_url_ok(text) from public, anon, authenticated;
revoke all on function private.event_section_ok(jsonb) from public, anon, authenticated;
revoke all on function private.event_sections_ok(jsonb) from public, anon, authenticated;
revoke all on function private.event_sections_of(jsonb) from public, anon, authenticated;
revoke all on function private.create_event_draft(uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.edit_event_draft(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.admin_edit_event(uuid, uuid, timestamptz, jsonb, jsonb, boolean, text)
  from public, anon, authenticated;
