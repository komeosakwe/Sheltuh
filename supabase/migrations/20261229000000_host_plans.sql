-- Host plans: which organisers have Pro, by subscription or as free access
-- given by an admin (docs/architecture.md, "Pro plan").
--
-- Sorts after 20261228000000_promo_codes.sql and needs nothing from it.
--
--   * private.host_plans: an organiser's Stripe customer and the state of
--     their subscription, per Stripe mode (`livemode`), so a test
--     subscription never gives Pro on the live site. The state is only ever
--     a copy of what Stripe said when asked (lib/server/host-plan.ts), never
--     of what a webhook event carried. `sync_started` and `sync_applied`
--     order those copies: each read of Stripe takes the next number first and
--     is saved only if no later one was, so reads that overlap can't leave an
--     older state behind. `past_due_since` is when a failed payment was first
--     seen: the days of grace count from it.
--   * private.host_plan_comps: free access: whose, until when, why, and which
--     admin gave and ended it. At most one open row per organiser
--     (host_plan_comps_open_key); a new one closes the one before. Rows are
--     kept as the record.
--   * private.grant_host_plan_comp / private.end_host_plan_comp: an admin
--     gives, changes or ends it, each logged on the organiser's log
--     (private.organiser_profile_edits, a `profile_edit` by the admin with
--     the reason), in the same transaction, like admin_remove_organiser_cover.
--
-- Locks: the two functions lock the organiser row first (for no key update),
-- the order every organiser-profile writer uses.
--
-- Indexes: the primary key serves every read of host_plans, and
-- host_plans_customer_key a webhook's lookup by customer.
-- host_plan_comps_open_key serves the read of current free access;
-- host_plan_comps_organiser_idx the cascade when an organiser is deleted. The
-- reports behind Pro need no index: they read orders by
-- orders_event_paid_created_idx, tickets by tickets_event_type_idx, views by
-- event_view_counts' key and events by events_organiser_created_idx.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated; execute revoked from PUBLIC, search_path pinned, nothing
-- security definer.
--
-- An organiser with a Stripe customer can't be deleted (on delete restrict),
-- as one with orders can't: the subscription would carry on with no record.
--
-- Additive: no existing table, function or row changes. The app before this
-- never reads it, and the new app without it has every host on Free. The
-- foreign keys briefly lock public.organisers and auth.users against writes;
-- it waits at most 5 seconds for that ("lock timeout": nothing was changed,
-- run it again). Reversible: drop the two functions and the two tables
-- (destructive once used: which hosts pay is then only in Stripe, and who had
-- free access only in the organisers' logs).

set local lock_timeout = '5s';

create table private.host_plans (
  organiser_id uuid not null references public.organisers (id) on delete restrict,
  livemode boolean not null,
  stripe_customer_id text not null check (char_length(stripe_customer_id) between 1 and 255),
  stripe_subscription_id text check (char_length(stripe_subscription_id) between 1 and 255),
  -- Stripe's word for it. A status this app doesn't know gives no access.
  status text check (status ~ '^[a-z_]{1,40}$'),
  current_period_end timestamptz,
  -- When a cancelled subscription ends, or ended.
  ends_at timestamptz,
  past_due_since timestamptz,
  sync_started bigint not null default 0,
  sync_applied bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organiser_id, livemode),
  constraint host_plans_customer_key unique (stripe_customer_id),
  constraint host_plans_subscription_key unique (stripe_subscription_id),
  constraint host_plans_status_of_subscription check ((status is null) = (stripe_subscription_id is null)),
  constraint host_plans_past_due check ((status is not distinct from 'past_due') = (past_due_since is not null)),
  constraint host_plans_sync_order check (sync_applied <= sync_started)
);

alter table private.host_plans enable row level security;
revoke all on table private.host_plans from public, anon, authenticated;

create table private.host_plan_comps (
  id uuid primary key default gen_random_uuid(),
  organiser_id uuid not null references public.organisers (id) on delete cascade,
  -- The last day it covers, in Melbourne, and the moment that day is over.
  until date not null,
  ends_at timestamptz not null,
  reason text not null check (char_length(reason) between 1 and 500),
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- Ended by an admin, or replaced by the next one.
  ended_at timestamptz,
  ended_by uuid references auth.users (id) on delete set null,
  constraint host_plan_comps_ends_after_start check (ends_at > created_at)
);

create unique index host_plan_comps_open_key on private.host_plan_comps (organiser_id) where ended_at is null;
create index host_plan_comps_organiser_idx on private.host_plan_comps (organiser_id);

alter table private.host_plan_comps enable row level security;
revoke all on table private.host_plan_comps from public, anon, authenticated;

-- Returns 'granted', 'unchanged' (the same date and reason already),
-- 'not_approved' or 'not_found'.
create function private.grant_host_plan_comp(p_organiser_id uuid, p_admin_id uuid, p_until date, p_reason text) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status public.organiser_status;
  v_open private.host_plan_comps;
begin
  select o.status into v_status from public.organisers o where o.id = p_organiser_id for no key update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'approved' then
    return 'not_approved';
  end if;

  select * into v_open from private.host_plan_comps c where c.organiser_id = p_organiser_id and c.ended_at is null;
  if found then
    if v_open.ends_at > now() and v_open.until = p_until and v_open.reason = p_reason then
      return 'unchanged';
    end if;
    update private.host_plan_comps set ended_at = now(), ended_by = p_admin_id where id = v_open.id;
  end if;

  insert into private.host_plan_comps (organiser_id, until, ends_at, reason, granted_by)
  values (p_organiser_id, p_until, (p_until + 1)::timestamp at time zone 'Australia/Melbourne', p_reason, p_admin_id);

  insert into private.organiser_profile_edits (organiser_id, kind, actor_id, changed_fields, reason)
  values (p_organiser_id, 'profile_edit', p_admin_id,
          jsonb_build_object('pro_access', jsonb_build_object(
            'old', case when v_open.ends_at > now() then v_open.until::text end, 'new', p_until::text)), p_reason);
  return 'granted';
end;
$$;

-- At any status of the organiser. Returns 'ended', 'unchanged' (none running:
-- nothing logged) or 'not_found'.
create function private.end_host_plan_comp(p_organiser_id uuid, p_admin_id uuid, p_reason text) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_until date;
begin
  perform 1 from public.organisers o where o.id = p_organiser_id for no key update;
  if not found then
    return 'not_found';
  end if;

  update private.host_plan_comps c set ended_at = now(), ended_by = p_admin_id
   where c.organiser_id = p_organiser_id and c.ended_at is null and c.ends_at > now()
  returning c.until into v_until;
  if not found then
    return 'unchanged';
  end if;

  insert into private.organiser_profile_edits (organiser_id, kind, actor_id, changed_fields, reason)
  values (p_organiser_id, 'profile_edit', p_admin_id,
          jsonb_build_object('pro_access', jsonb_build_object('old', v_until::text, 'new', null)), p_reason);
  return 'ended';
end;
$$;

revoke all on function private.grant_host_plan_comp(uuid, uuid, date, text) from public, anon, authenticated;
revoke all on function private.end_host_plan_comp(uuid, uuid, text) from public, anon, authenticated;
