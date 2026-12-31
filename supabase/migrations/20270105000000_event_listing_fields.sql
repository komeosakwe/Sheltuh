-- Event listing fields (search pages, Dec 2026; docs/architecture.md, "Event
-- listing fields"): the city an event is in, for the city pages, and three
-- optional fields the organiser writes for the event page.
--
--   * private.event_city(lat, lng) returns text: the slug of the nearest of
--     four city centres ('melbourne', 'sydney', 'brisbane', 'perth') within
--     25 km of the venue pin (inclusive; great-circle distance, haversine on
--     a 6371 km sphere), else null; null for no pin. The centres (each city's
--     GPO), the slugs and the radius are lib/cities.ts CITIES and
--     CITY_RADIUS_KM, whose cityAt is the same rule (/community counts its
--     scenes with the same radius and centres). Ties go to the slug,
--     alphabetically (none can happen: the centres are hundreds of km apart).
--     A latitude outside -90..90 or longitude outside -180..180 (Infinity
--     and NaN included) is null, not an error, so events_venue_pin_bounds
--     still refuses such a pin with its own check violation. Immutable,
--     strict, parallel safe, pins its search_path, not security definer,
--     execute revoked from PUBLIC, anon and authenticated.
--   * public.events.city: text, generated always as
--     private.event_city(venue_lat, venue_lng) stored. Postgres keeps it in
--     step with the pin on every insert and update; no write function sets it
--     and nothing can (a generated column can't be written). Existing rows
--     get their value as the column is added (no separate backfill).
--     CHANGING THE RULE (a centre, the radius, a new city): redefining
--     event_city does NOT recompute stored rows. It needs a migration that
--     drops the column (and its index), redefines the function, and adds the
--     column again, which rewrites public.events as this one does.
--   * events_city_starts_idx (city, starts_at, id) where status =
--     'published': the city pages read published events of one city in the
--     feed's order (starts_at, id), as events_status_starts_idx serves the
--     whole feed. Partial on status, so drafts and past reviews stay out.
--   * public.events.summary: text, null when there is none. The one-line
--     summary for the event page's description and search results. Check
--     events_summary_check: private.before_you_go_text_ok with 100 (1 to 100
--     characters, trimmed, no two spaces in a row, one line, no control,
--     invisible, text-direction or other default-ignorable character; the
--     ticket note's rules). Plain text: refusing web and email addresses is
--     the API's rule, as for the ticket note and "Before you go" (no column
--     in the database checks text for links).
--   * public.events.access_details: text, null when there is none. Access
--     information (step-free entry, accessible toilets and the like). Check
--     events_access_details_check: private.event_section_body_ok with 300 (1
--     to 300 characters; lines joined by "\n", each passing the text rules,
--     at most one empty line in a row and none first or last: a custom
--     section's body rules, 20261219000100_event_age_sections.sql).
--   * public.events.postcode: text, null when there is none. Check
--     events_postcode_check: four digits (^[0-9]{4}$). Part of the address:
--     not editable live.
--   * private.create_event_draft, edit_event_draft and admin_edit_event read
--     p_fields' summary, accessDetails and postcode (text): create stores them
--     (absent, null or '': null); both edits keep the stored values when a key
--     isn't sent (every caller before the API change) and clear them with an
--     explicit null or ''. admin_edit_event compares and logs them with the
--     event's other fields (changes.summary, changes.accessDetails,
--     changes.postcode in its 'edited' entry). private.organiser_edit_live_event
--     also takes summary and accessDetails (not postcode: the address isn't
--     live-editable), compared, logged (through live_edit_log_value) and
--     limited like its other fields. Each is redefined from its latest
--     definition (the three from 20261219000100_event_age_sections.sql, the
--     live edit from 20261219000400_live_edit_log_digest.sql), same
--     signatures, everything else unchanged. admin_create_event calls
--     create_event_draft: no change.
--
-- Access model as everywhere else: no new table; RLS stays on; the columns
-- have no grants of their own; every new or redefined function pins its
-- search_path, isn't security definer and has execute revoked from PUBLIC,
-- anon and authenticated.
--
-- Locks: adding a stored generated column rewrites public.events (and
-- rebuilds its indexes) under an ACCESS EXCLUSIVE lock, so reads and writes
-- of events wait for it: brief at today's size (a few thousand rows at
-- most), but run it at a quiet time. The index is then built in the same
-- transaction under that lock.
--
-- Additive. Apply it before the app that reads the columns deploys. The app
-- before it keeps working against it: it never selects the new columns or
-- sends the keys, so its creates store null and its edits keep the stored
-- values. Not destructive. Reversible: restore create_event_draft,
-- edit_event_draft and admin_edit_event from
-- 20261219000100_event_age_sections.sql and organiser_edit_live_event from
-- 20261219000400_live_edit_log_digest.sql (create or replace), then drop the
-- index, the three constraints, the columns city, summary, access_details and
-- postcode (losing what organisers wrote; deploy an app that doesn't select
-- them first), and private.event_city.

-- ---------------------------------------------------------------------------
-- The city
-- ---------------------------------------------------------------------------

-- The nearest city centre within 25 km of a pin, by slug; null for none or no pin. lib/cities.ts cityAt.
-- plpgsql so the range test runs first: a pin that isn't a finite latitude and longitude (Infinity, NaN) is
-- null here rather than an error from sin(), so the row's own checks (events_venue_pin_bounds) still decide
-- the write, as before this column. The generated column is computed before the checks.
create function private.event_city(p_lat double precision, p_lng double precision) returns text
language plpgsql
immutable
strict
parallel safe
set search_path = ''
as $$
begin
  if not (p_lat between -90 and 90 and p_lng between -180 and 180) then
    return null;
  end if;
  return (
    select c.slug
      from (values ('melbourne', -37.8136::double precision, 144.9631::double precision),
                   ('sydney', -33.8688::double precision, 151.2093::double precision),
                   ('brisbane', -27.4698::double precision, 153.0251::double precision),
                   ('perth', -31.9523::double precision, 115.8613::double precision)) as c (slug, lat, lng)
           cross join lateral (
             select sin(radians(p_lat - c.lat) / 2) as s_lat, sin(radians(p_lng - c.lng) / 2) as s_lng) s
           cross join lateral (
             select 2 * 6371 * asin(least(1::double precision,
                      sqrt(s.s_lat * s.s_lat + cos(radians(c.lat)) * cos(radians(p_lat)) * s.s_lng * s.s_lng))) as km) d
     where d.km <= 25
     order by d.km, c.slug
     limit 1);
end;
$$;

revoke all on function private.event_city(double precision, double precision) from public, anon, authenticated;

alter table public.events
  add column city text generated always as (private.event_city(venue_lat, venue_lng)) stored,
  add column summary text,
  add column access_details text,
  add column postcode text,
  add constraint events_summary_check
    check (summary is null or private.before_you_go_text_ok(summary, 100)),
  add constraint events_access_details_check
    check (access_details is null or private.event_section_body_ok(access_details, 300)),
  add constraint events_postcode_check
    check (postcode is null or postcode ~ '^[0-9]{4}$');

create index events_city_starts_idx on public.events (city, starts_at, id) where status = 'published';

comment on column public.events.city is
  'Generated: the city slug (melbourne, sydney, brisbane, perth) whose centre is within 25 km of the venue pin, else null (private.event_city). Changing the rule means dropping and re-adding the column.';
comment on column public.events.summary is
  'One-line summary, 1 to 100 characters; null for none.';
comment on column public.events.access_details is
  'Access information, 1 to 300 characters; null for none.';
comment on column public.events.postcode is
  'The venue''s four-digit postcode; null for none.';

-- ---------------------------------------------------------------------------
-- Creating, the organiser's edit, an admin's edit and the live edit
-- ---------------------------------------------------------------------------

-- As in 20261219000100_event_age_sections.sql, plus summary, accessDetails and postcode (absent, null or '': null).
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
     ticket_note, last_entry_at, age_restriction, sections, summary, access_details, postcode)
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
    private.event_sections_of(p_fields),
    nullif(p_fields ->> 'summary', ''),
    nullif(p_fields ->> 'accessDetails', ''),
    nullif(p_fields ->> 'postcode', '')
  )
  returning id into v_id;

  perform private.replace_ticket_types(v_id, p_ticket_types);
  return v_id;
end;
$$;

-- As in 20261219000100_event_age_sections.sql, plus summary, accessDetails and postcode: sent, as sent (null or ''
-- clears it); not sent, kept.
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
         e.ticket_note, e.last_entry_at, e.age_restriction, e.sections, e.summary, e.access_details, e.postcode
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
    sections = case when p_fields ? 'sections' then private.event_sections_of(p_fields) else v_event.sections end,
    summary = case when p_fields ? 'summary' then nullif(p_fields ->> 'summary', '') else v_event.summary end,
    access_details = case when p_fields ? 'accessDetails' then nullif(p_fields ->> 'accessDetails', '')
                          else v_event.access_details end,
    postcode = case when p_fields ? 'postcode' then nullif(p_fields ->> 'postcode', '') else v_event.postcode end
  where id = p_event_id;

  if v_mode <> 'external' then
    perform private.replace_ticket_types(p_event_id, p_ticket_types);
  end if;
  return 'updated';
end;
$$;

-- As in 20261219000100_event_age_sections.sql, plus summary, accessDetails and postcode: compared, logged (old and
-- new: changes.summary, changes.accessDetails, changes.postcode) and written with the other fields; sent, as sent
-- (null or '' clears it); not sent, the stored values (so no change is seen).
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
  v_summary text;
  v_access_details text;
  v_postcode text;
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
  -- As edit_event_draft reads them: sent, as sent (null or '' clears it); not sent, kept.
  v_summary := case when p_fields ? 'summary' then nullif(p_fields ->> 'summary', '') else v_event.summary end;
  v_access_details := case when p_fields ? 'accessDetails' then nullif(p_fields ->> 'accessDetails', '')
                           else v_event.access_details end;
  v_postcode := case when p_fields ? 'postcode' then nullif(p_fields ->> 'postcode', '') else v_event.postcode end;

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
    'summary', v_event.summary,
    'accessDetails', v_event.access_details,
    'postcode', v_event.postcode,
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
    'summary', v_summary,
    'accessDetails', v_access_details,
    'postcode', v_postcode,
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
      sections = v_sections,
      summary = v_summary,
      access_details = v_access_details,
      postcode = v_postcode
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

-- As in 20261219000400_live_edit_log_digest.sql, plus summary and accessDetails: allowed keys, sent as sent (null
-- or '' clears it), not sent kept; compared, logged and written with the other fields. postcode stays refused
-- (the address isn't live-editable).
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
  v_summary text;
  v_access_details text;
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
   where k not in ('description', 'category', 'beforeYouGo', 'ticketNote', 'ageRestriction', 'sections',
                   'summary', 'accessDetails')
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
         e.age_restriction, e.sections, e.summary, e.access_details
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
  v_summary := case when p_fields ? 'summary' then nullif(p_fields ->> 'summary', '') else v_event.summary end;
  v_access_details := case when p_fields ? 'accessDetails' then nullif(p_fields ->> 'accessDetails', '')
                           else v_event.access_details end;

  -- Old and new, in the API's names (as admin_edit_event logs them); only what changes is logged. Compared
  -- whole here; a long value is shortened only as it's logged (below).
  v_old := jsonb_build_object(
    'description', v_event.description,
    'category', v_event.category::text,
    'beforeYouGo', v_event.before_you_go,
    'ticketNote', v_event.ticket_note,
    'ageRestriction', v_event.age_restriction,
    'sections', v_event.sections,
    'summary', v_event.summary,
    'accessDetails', v_event.access_details);
  v_new := jsonb_build_object(
    'description', v_description,
    'category', v_category::text,
    'beforeYouGo', v_before_you_go,
    'ticketNote', v_ticket_note,
    'ageRestriction', v_age,
    'sections', v_sections,
    'summary', v_summary,
    'accessDetails', v_access_details);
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
    sections = v_sections,
    summary = v_summary,
    access_details = v_access_details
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

revoke all on function private.create_event_draft(uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.edit_event_draft(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.admin_edit_event(uuid, uuid, timestamptz, jsonb, jsonb, boolean, text)
  from public, anon, authenticated;
revoke all on function private.organiser_edit_live_event(uuid, uuid, uuid, timestamptz, jsonb, integer, interval, integer, interval)
  from public, anon, authenticated;
