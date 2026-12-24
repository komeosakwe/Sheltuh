-- Note on the ticket and last entry (owner request, Dec 2026; docs/architecture.md,
-- "Ticket note and last entry"): two optional event fields for the people
-- going.
--
--   * public.events.ticket_note: text, null when there is none. The line the
--     organiser writes for every ticket ("Be here. Be now. Phones stay in the
--     pouch."), shown under the event's name on the buyer's ticket. Only ticket
--     holders see it (the ticket page, a ticket offer, a received ticket),
--     never the public event. Check events_ticket_note_check holds what the API
--     stores (lib/ticket-note.ts, parsed by lib/server/event-input.ts
--     parseTicketNote) whatever is sent, with the "Before you go" text rules
--     (private.before_you_go_text_ok, 20261204000000_event_before_you_go.sql)
--     and a limit of 60: 1 to 60 characters (char_length: code points, as the
--     API counts them after NFC), trimmed, no two spaces in a row, one line,
--     no control, invisible, text-direction or other default-ignorable
--     character the API refuses. A blank note is stored as null, never ''.
--     Plain text: the API refuses web and email addresses and stores anything
--     HTML-like as typed; every display escapes it.
--   * public.events.last_entry_at: timestamptz, null when there is none. The
--     latest time people can arrive, an instant like starts_at and ends_at
--     (the API reads it as a local date and time in the event's zone, as it
--     reads the start and end). Check events_last_entry_check: at or after
--     the start and before the end. Shown on the tickets and on the public
--     event page.
--   * Both checks call immutable expressions only (the text check is the
--     private, revoked before_you_go_text_ok, as events_before_you_go_check
--     already does). Tightening before_you_go_text_ok later now governs both
--     columns: check the stored notes and rows first.
--   * private.create_event_draft, edit_event_draft and admin_edit_event read
--     p_fields' ticketNote (text) and lastEntryAt (an ISO instant): create
--     stores them (absent or null: null); both edits keep the stored values
--     when a key isn't sent (a caller from before this migration: the deploy
--     window) and clear them with an explicit null. A stored last entry that
--     an edit's new start and end no longer hold, with the key not sent, is
--     cleared rather than refused by the check (which would be a 500 to a
--     caller that never sent the field); the API always sends it with the
--     times it checked it against. admin_edit_event compares and logs both
--     with the event's other fields (changes.ticketNote, changes.lastEntryAt
--     in its 'edited' entry). Each is redefined from its latest definition
--     (all three from 20261204000000_event_before_you_go.sql), everything else
--     unchanged.
--   * The review rules don't change: an organiser edits only a draft or a
--     rejected event (edit_event_draft's not_editable), so both fields go
--     through the same publish or review as the description; an admin's edit
--     of a published event is the admin's own, as for any other field.
--   * publish_event, submit_event, admin_create_event (which calls
--     create_event_draft) and the reads need no change: the API's
--     EVENT_COLUMNS, CUSTOMER_ORDER_SELECT and the ticket transfer views
--     select the columns. The dead private.update_event_draft (unused since
--     20261022000000_external_ticketing.sql, execute revoked) would hit
--     events_last_entry_check if it moved the times of an event with a last
--     entry; nothing calls it.
--
-- No index: nothing filters or sorts on them.
--
-- Access model as everywhere else: no new table; RLS stays on; the columns
-- have no grants of their own; every redefined function pins its
-- search_path, isn't security definer and has execute revoked from PUBLIC,
-- anon and authenticated.
--
-- Additive. The columns have no default (no table rewrite); validating the
-- checks scans public.events once under the ALTER's lock (every row is null).
-- Apply it before the app that reads the columns deploys (every event read
-- selects them). The previous app keeps working against it: it never sends
-- the keys, so its creates store null and its edits keep the stored values
-- (a last entry its new times no longer hold aside: cleared). Not
-- destructive. Reversible: restore create_event_draft, edit_event_draft and
-- admin_edit_event from 20261204000000_event_before_you_go.sql, then drop the
-- two constraints and the two columns (which loses every note and last entry
-- organisers wrote; deploy an app that doesn't select them first).

alter table public.events
  add column ticket_note text,
  add column last_entry_at timestamptz,
  add constraint events_ticket_note_check
    check (ticket_note is null or private.before_you_go_text_ok(ticket_note, 60)),
  add constraint events_last_entry_check
    check (last_entry_at is null or (last_entry_at >= starts_at and last_entry_at < ends_at));

comment on column public.events.ticket_note is
  'The organiser''s line on every ticket (1-60 characters, one line, plain text); ticket holders only, never public. Null for none.';
comment on column public.events.last_entry_at is
  'The latest time people can arrive: at or after starts_at, before ends_at. Null for none.';

-- ---------------------------------------------------------------------------
-- Creating, the organiser's edit and an admin's edit
-- ---------------------------------------------------------------------------

-- As in 20261204000000_event_before_you_go.sql, plus ticketNote and lastEntryAt (absent or null: null).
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
     ticket_note, last_entry_at)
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
    (p_fields ->> 'lastEntryAt')::timestamptz
  )
  returning id into v_id;

  perform private.replace_ticket_types(v_id, p_ticket_types);
  return v_id;
end;
$$;

-- As in 20261204000000_event_before_you_go.sql, plus ticketNote and lastEntryAt: sent, as sent (null clears
-- it); not sent, kept, except a last entry the new times no longer hold (start <= last entry < end), which is
-- cleared rather than refused by events_last_entry_check (a 500 to a caller that never sent it).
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
begin
  select e.status, e.ticketing_mode, e.external_ticket_url, e.refund_policy, e.refund_days, e.state, e.time_zone,
         e.location_source, e.venue_place_id, e.venue_lat, e.venue_lng, e.external_price_from_cents, e.before_you_go,
         e.ticket_note, e.last_entry_at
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
    end
  where id = p_event_id;

  if v_mode <> 'external' then
    perform private.replace_ticket_types(p_event_id, p_ticket_types);
  end if;
  return 'updated';
end;
$$;

-- As in 20261204000000_event_before_you_go.sql, plus ticketNote and lastEntryAt: compared, logged (old and
-- new) and written with the other fields; not sent, the stored values (so no change is seen), except a last
-- entry the new times no longer hold, which is cleared (and that is logged).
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
      last_entry_at = v_last_entry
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

revoke all on function private.create_event_draft(uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.edit_event_draft(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.admin_edit_event(uuid, uuid, timestamptz, jsonb, jsonb, boolean, text)
  from public, anon, authenticated;
