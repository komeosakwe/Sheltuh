-- Share counts (docs/architecture.md, "Share counts"): how often each event
-- is shared, and how, counted per event, share method and Melbourne day.
--
--   * public.event_share_counts: a daily counter per (event, method, day).
--     Nothing about who shared is stored: no user id, IP address, device,
--     user agent or link. The method is one of a fixed set, the ways the
--     site and the app let someone share an event (lib/api/types.ts
--     SHARE_METHODS, the same list).
--   * private.record_share: counts one share of a published event, within a
--     per-event cap per window (private.take_event_rate_limit, bucket
--     'shares', keyed on the event, never on a person), as one upsert.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated; the function pins its search_path, isn't security definer
-- and has execute revoked from PUBLIC, anon and authenticated.
--
-- Additive, not destructive. Reversible: drop function
-- private.record_share(uuid, text, integer, interval) and drop table
-- public.event_share_counts (the counts are lost). The API answers 204
-- without counting while the table is missing, and the admin page says
-- counting hasn't started.

create table public.event_share_counts (
  event_id uuid not null references public.events (id) on delete cascade,
  -- How it was shared (keep in step with SHARE_METHODS in lib/api/types.ts).
  method text not null check (method in (
    'native_share',     -- the web's Share button: the device's share sheet opened and was used
    'copy_link',        -- the event's link copied (Share button fallback, story screen, ticket page)
    'instagram_story',  -- the story card handed to the share sheet ("Share to Instagram" / "Share to story")
    'story_download',   -- the story card saved or downloaded as an image
    'whatsapp',         -- the ticket page's "More ways": WhatsApp
    'messages',         -- … Messages (sms:)
    'email',            -- … Email (mailto:)
    'app_share'         -- the app's Share: the system share sheet was used
  )),
  -- The Australia/Melbourne calendar day the shares were counted on.
  day date not null,
  shares integer not null check (shares >= 0),
  primary key (event_id, method, day)
);
-- The primary key serves the upsert, one event's counts and the events FK
-- cascade. The admin report sums the whole table (a few rows per event per
-- share-active day), so no index on day: it would only help a filter this
-- table is too small to need.

alter table public.event_share_counts enable row level security;
revoke all on public.event_share_counts from anon, authenticated;

-- Counts one share of p_event_id by p_method. Returns:
--   'recorded'     counted
--   'not_found'    no such event, or it isn't published
--   'rate_limited' over p_limit shares per p_window for this event: not counted
-- A method outside the table's check is refused by the check (the API only
-- sends listed ones). Like private.record_view: no row lock on the event and
-- no exception block; the event's cap row, then the counter, in that order.
create function private.record_share(p_event_id uuid, p_method text, p_limit integer, p_window interval)
returns text
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = p_event_id and e.status = 'published';
  if not found then
    return 'not_found';
  end if;

  if not private.take_event_rate_limit(p_event_id, 'shares', p_limit, p_window) then
    return 'rate_limited';
  end if;

  insert into public.event_share_counts as c (event_id, method, day, shares)
  values (p_event_id, p_method, (now() at time zone 'Australia/Melbourne')::date, 1)
  on conflict (event_id, method, day) do update set shares = c.shares + 1;
  return 'recorded';
end;
$$;

revoke all on function private.record_share(uuid, text, integer, interval) from public, anon, authenticated;
