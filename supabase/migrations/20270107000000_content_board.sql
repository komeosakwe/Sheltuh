-- The content board (docs/architecture-content-board.md): content ideas,
-- scripts, social posts and their publishing schedule, grouped into
-- campaigns, for admins and the sales role. Behind NEXT_PUBLIC_CONTENT_BOARD.
--
--   * private.content_campaigns: a name, a goal and an optional date range.
--   * private.content_campaign_events: the events a campaign is for (none,
--     one or more). Written only with the campaign, by
--     private.save_content_campaign, in one transaction.
--   * private.content_items: one post, reel, story, email or blog post. Its
--     stage (idea → script → ready → scheduled → posted), channel, optional
--     event, campaign, campaign link (a URL with utm_* parameters, as the
--     admin Campaign links page makes) and tracking link (one of the event's
--     organiser tracking links, whose views and paid orders the board shows),
--     the script or caption, when it's scheduled (UTC), where it was posted,
--     who owns it, notes, and who created and last changed it.
--
-- Nothing here posts to a social network or sends email.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated; private.save_content_campaign's execute is revoked from
-- PUBLIC. Additive: new tables and a new function only, nothing existing
-- changes, so the code can go live before or after it (the board answers 503
-- until it's run). Reversible: drop function
-- private.save_content_campaign(uuid, integer, text, text, date, date, uuid[], uuid),
-- then drop table private.content_items, private.content_campaign_events,
-- private.content_campaigns (everything on the board is lost).

set local lock_timeout = '5s';

create table private.content_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  goal text not null default '' check (char_length(goal) <= 500),
  starts_on date,
  ends_on date,
  -- Bumped on every change: a save from a screen showing an older one is refused (409).
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_campaigns_dates check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
alter table private.content_campaigns enable row level security;
revoke all on table private.content_campaigns from public, anon, authenticated;

create table private.content_campaign_events (
  campaign_id uuid not null references private.content_campaigns (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  primary key (campaign_id, event_id)
);
-- An event's deletion finds its rows.
create index content_campaign_events_event_idx on private.content_campaign_events (event_id);
alter table private.content_campaign_events enable row level security;
revoke all on table private.content_campaign_events from public, anon, authenticated;

create table private.content_items (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  kind text not null check (kind in ('post', 'reel', 'story', 'email', 'blog')),
  channel text not null check (channel in ('instagram', 'tiktok', 'facebook', 'email', 'website', 'other')),
  stage text not null default 'idea' check (stage in ('idea', 'script', 'ready', 'scheduled', 'posted')),
  event_id uuid references public.events (id) on delete set null,
  campaign_id uuid references private.content_campaigns (id) on delete set null,
  -- A link with utm_* parameters on the site's own address (checked by the API, lib/content-board.ts).
  campaign_url text not null default '' check (char_length(campaign_url) <= 600),
  tracking_link_id uuid references public.event_tracking_links (id) on delete set null,
  -- Plain text with the formatted-text markers (lib/formatted-text.ts), as typed.
  script text not null default '' check (char_length(script) <= 10000),
  scheduled_at timestamptz,
  posted_url text not null default '' check (char_length(posted_url) <= 600),
  owner_id uuid references auth.users (id) on delete set null,
  notes text not null default '' check (char_length(notes) <= 5000),
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Scheduled means there's a time: the calendar puts it there.
  constraint content_items_scheduled_time check (stage <> 'scheduled' or scheduled_at is not null)
  -- A tracking link is one of the item's event's (the API checks it). No check
  -- here: deleting the event sets event_id null before its links' deletion sets
  -- tracking_link_id null, and a check between the two would refuse it.
);
create index content_items_scheduled_idx on private.content_items (scheduled_at) where scheduled_at is not null;
create index content_items_campaign_idx on private.content_items (campaign_id) where campaign_id is not null;
create index content_items_event_idx on private.content_items (event_id) where event_id is not null;
create index content_items_tracking_link_idx on private.content_items (tracking_link_id) where tracking_link_id is not null;
alter table private.content_items enable row level security;
revoke all on table private.content_items from public, anon, authenticated;

-- A campaign and its events, in one transaction. p_id null: a new campaign.
-- Otherwise p_version must be the version the caller's screen showed.
-- Returns the campaign's id and its version now; no row when p_id doesn't
-- exist; version 0 when it has changed since (nothing is saved). Events that
-- don't exist are skipped (the API checks them first; one deleted meanwhile
-- is simply gone).
create function private.save_content_campaign(
  p_id uuid,
  p_version integer,
  p_name text,
  p_goal text,
  p_starts_on date,
  p_ends_on date,
  p_events uuid[],
  p_by uuid
) returns table (id uuid, version integer)
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_version integer;
begin
  if p_id is null then
    insert into private.content_campaigns (name, goal, starts_on, ends_on, created_by, updated_by)
    values (p_name, p_goal, p_starts_on, p_ends_on, p_by, p_by)
    returning content_campaigns.id, content_campaigns.version into v_id, v_version;
  else
    select c.version into v_version from private.content_campaigns c where c.id = p_id for update;
    if not found then
      return;
    end if;
    if v_version <> p_version then
      return query select p_id, 0;
      return;
    end if;
    update private.content_campaigns c
       set name = p_name, goal = p_goal, starts_on = p_starts_on, ends_on = p_ends_on,
           version = c.version + 1, updated_by = p_by, updated_at = now()
     where c.id = p_id
    returning c.id, c.version into v_id, v_version;
    delete from private.content_campaign_events ce where ce.campaign_id = v_id;
  end if;
  insert into private.content_campaign_events (campaign_id, event_id)
  select v_id, e.id from public.events e where e.id = any (coalesce(p_events, '{}'::uuid[]))
  on conflict do nothing;
  return query select v_id, v_version;
end;
$$;
revoke execute on function private.save_content_campaign(uuid, integer, text, text, date, date, uuid[], uuid) from public, anon, authenticated;
