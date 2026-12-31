-- Sale emails for hosts, 2 of 2: an email to an event's host when an order for
-- it is paid or a free booking is confirmed (docs/architecture.md, "Sale
-- emails"). 1 of 2 is 20261227000000_host_sale_emails.sql, which must be
-- committed first (this file stops if it isn't there).
--
--   * private.host_sales: one row per order that became paid from now on, for
--     an approved organiser with an account that hasn't turned sale emails
--     off. Ids and times only: no buyer, no amount. The primary key (the
--     order) is what makes each sale reported at most once. `job_id` is the
--     outbox job that reports it (null: waiting; not a foreign key, because
--     private.purge_operational_data deletes sent jobs after 90 days and a
--     purge must never make a sale waiting again). `send_started_at` is set
--     straight before the mail server is called, and cleared only if nothing
--     was delivered. `refused`: the job that had it ran out of attempts with
--     nothing delivered, so it goes in the event's next email but doesn't
--     start one. `event_id` is the order's own and has no foreign key of its
--     own, so recording a sale takes no lock beyond the order row the payment
--     already holds; the row goes with its order.
--   * Trigger orders_host_sale on public.orders: records the sale in the
--     transaction that makes the order paid, whichever path did it. One
--     insert, no email and no outbox write. It never fails the payment: an
--     error is caught and reported as a warning with its SQLSTATE only. An
--     order paid before this migration has no row, so it is never emailed.
--   * private.host_sale_email_opt_outs: the organisers who turned these
--     emails off (on by default: no row).
--   * private.queue_host_sale_emails(limit, host jobs, window, free window,
--     daily, max age, order): queues a job for each event (or only the given
--     order's) with waiting sales and none queued. Due now, or `window` after
--     the event's last sale email (`free window` for an event whose tickets
--     are all free), or, once `daily` have gone out in 24 hours, when the
--     oldest of those is 24 hours old. Sales made meanwhile wait for the same
--     job: that is the grouping. An organiser has at most `host jobs` queued
--     at once, and organisers take turns, one event each, paid events first.
--     Sales older than `max age` are left alone for good.
--   * private.lease_host_sale_job(order, lease, max attempts): leases that
--     order's event's job if it's due, for the send after a checkout's
--     response. Same columns as private.lease_outbox_jobs, which the email
--     cron uses.
--   * private.claim_host_sales(job, lease, max age): the worker holding the
--     job's lease takes every waiting sale of its event: 'claimed',
--     'lease_lost', or 'uncertain' (an earlier attempt called the mail server
--     and never said how it went: it may have been delivered, so it isn't
--     sent again).
--   * private.take_host_sale_allowance(user, host daily, free, free daily,
--     daily): one email from the host's allowance and the platform's, all or
--     nothing: 'ok', or which ran out ('host', 'free', 'platform').
--   * private.start_host_sale_email(job, lease, orders): the last check
--     before the mail server: the lease is held and in date, the organiser is
--     still approved with these emails on, and as many of the job's orders
--     are still paid as the email says. Marks the sales as started.
--   * private.release_host_sale_email(job, lease, final): after a send that
--     delivered nothing, clears that mark, so the job's retry may send; on
--     the last attempt, hands the sales to the event's next email.
--   * private.set_host_sale_emails(organiser, user, on, limit, window): the
--     setting (PUT /api/organisers/me/sale-emails).
--
-- Indexes: host_sales_waiting_idx (the queueing and the claim) and
-- host_sales_job_idx (a job's sales).
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated, every function's execute revoked from PUBLIC and its
-- search_path pinned. No security definer.
--
-- Locks: run it off-peak, as one query. The foreign keys and the trigger lock
-- public.organisers and public.orders (writes wait, so a checkout finishes a
-- moment later; reads don't wait), briefly: nothing is scanned. It never
-- locks private.email_outbox (see the first file). It waits at most 5 seconds
-- for a lock: on "lock timeout" (or a deadlock) nothing was changed, so run
-- it again.
--
-- Additive: the previous app never calls these functions, and the new app
-- works without this file (no sale emails, and the setting isn't shown).
-- Sales recorded before the app that emails them is live are only emailed if
-- they're under two days old by then. Reversible, not destructive: drop the
-- trigger orders_host_sale, the eight functions and the two tables, then see
-- the first file's header. That forgets who turned the emails off. Rolling
-- back only the app: delete the pending `host_sale` jobs (the previous app
-- never sends them and they'd show as overdue).

set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from pg_attribute where attrelid = to_regclass('private.email_outbox')
                    and attname = 'host_sale_event_id' and not attisdropped) then
    raise exception 'Run 20261227000000_host_sale_emails.sql first.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The setting, and the sales waiting to be reported
-- ---------------------------------------------------------------------------

create table private.host_sale_email_opt_outs (
  organiser_id uuid primary key references public.organisers (id) on delete cascade,
  opted_out_at timestamptz not null default now()
);

alter table private.host_sale_email_opt_outs enable row level security;
revoke all on private.host_sale_email_opt_outs from public, anon, authenticated;

create table private.host_sales (
  order_id text primary key references public.orders (id) on delete cascade,
  event_id uuid not null,
  sold_at timestamptz not null default now(),
  job_id bigint,
  send_started_at timestamptz,
  refused boolean not null default false,
  constraint host_sales_started_has_job check (send_started_at is null or job_id is not null)
);

create index host_sales_waiting_idx on private.host_sales (sold_at) where job_id is null;
create index host_sales_job_idx on private.host_sales (job_id) where job_id is not null;

alter table private.host_sales enable row level security;
revoke all on private.host_sales from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Recording a sale
-- ---------------------------------------------------------------------------

create function private.record_host_sale() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  begin
    insert into private.host_sales (order_id, event_id)
    select new.id, new.event_id
      from public.events e
      join public.organisers g on g.id = e.organiser_id
     where e.id = new.event_id and g.owner_user_id is not null and g.status = 'approved'
       and not exists (select 1 from private.host_sale_email_opt_outs x where x.organiser_id = g.id)
    on conflict (order_id) do nothing;
  exception when others then
    raise warning 'a sale was not recorded for its host''s email (SQLSTATE %); the order itself is kept', sqlstate;
  end;
  return null;
end;
$$;

create trigger orders_host_sale
  after update of status on public.orders
  for each row
  when (new.status = 'paid' and old.status is distinct from 'paid')
  execute function private.record_host_sale();

-- ---------------------------------------------------------------------------
-- Queueing, and the steps of a send
-- ---------------------------------------------------------------------------

create function private.queue_host_sale_emails(
  p_limit integer, p_host_jobs integer, p_window interval, p_free_window interval, p_daily integer,
  p_max_age interval, p_order_id text default null
) returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_queued integer;
begin
  if p_limit is null or p_host_jobs is null or p_window is null or p_free_window is null or p_daily is null
     or p_daily < 1 or p_max_age is null then
    raise exception 'queue_host_sale_emails: a limit or window is missing or out of range';
  end if;
  with waiting as (
    select s.event_id, min(s.sold_at) as first_sale
      from private.host_sales s
     where s.job_id is null and not s.refused and s.sold_at > now() - p_max_age
       and (p_order_id is null
            or s.event_id = (select h.event_id from private.host_sales h where h.order_id = p_order_id))
       and not exists (select 1 from private.email_outbox j
                        where j.host_sale_event_id = s.event_id and j.status in ('pending', 'sending'))
     group by s.event_id
  ),
  turns as (
    select w.event_id, w.first_sale, e.is_free, e.organiser_id,
           row_number() over (partition by e.organiser_id order by e.is_free, w.first_sale, w.event_id) as turn
      from waiting w
      join public.events e on e.id = w.event_id
  ),
  picked as (
    select t.event_id, t.first_sale, t.is_free, t.turn
      from turns t
     where t.turn + (select count(*) from public.events e
                       join private.email_outbox j on j.host_sale_event_id = e.id and j.status in ('pending', 'sending')
                      where e.organiser_id = t.organiser_id) <= p_host_jobs
     order by t.turn, t.is_free, t.first_sale, t.event_id
     limit p_limit
  ),
  made as (
    -- In turn: jobs due at the same moment are leased in id order.
    insert into private.email_outbox (kind, host_sale_event_id, next_attempt_at)
    select 'host_sale', p.event_id,
           -- greatest() ignores nulls: no earlier email, no wait.
           greatest(
             now(),
             (select max(j.sent_at) from private.email_outbox j
               where j.host_sale_event_id = p.event_id and j.status = 'sent')
               + case when p.is_free then p_free_window else p_window end,
             (select j.sent_at from private.email_outbox j
               where j.host_sale_event_id = p.event_id and j.status = 'sent'
               order by j.sent_at desc offset p_daily - 1 limit 1) + interval '24 hours')
      from picked p
     order by p.turn, p.is_free, p.first_sale, p.event_id
    on conflict (host_sale_event_id) where host_sale_event_id is not null and status in ('pending', 'sending')
    do nothing
    returning 1
  )
  select count(*)::integer into v_queued from made;
  return v_queued;
end;
$$;

create function private.lease_host_sale_job(p_order_id text, p_lease interval, p_max_attempts integer)
returns table (
  job_id bigint, job_kind text, job_order_id text, job_waitlist_entry_id uuid, job_follow_id uuid,
  job_event_id uuid, job_organiser_id uuid, job_lease_token uuid, job_attempts integer)
language plpgsql
set search_path = ''
as $$
begin
  return query
  with picked as (
    select o.id from private.email_outbox o
     where o.host_sale_event_id = (select s.event_id from private.host_sales s where s.order_id = p_order_id)
       and ((o.status = 'pending' and o.next_attempt_at <= now())
         or (o.status = 'sending' and o.lease_expires_at <= now()))
       and o.attempts < p_max_attempts
     limit 1
       for update skip locked
  )
  update private.email_outbox o
     set status = 'sending', lease_token = gen_random_uuid(), lease_expires_at = now() + p_lease,
         attempts = o.attempts + 1
    from picked
   where o.id = picked.id
  returning o.id, o.kind, o.order_id, o.waitlist_entry_id, o.follow_id, o.event_id, o.organiser_id,
            o.lease_token, o.attempts;
end;
$$;

create function private.claim_host_sales(p_job_id bigint, p_lease_token uuid, p_max_age interval) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_event uuid;
begin
  select j.host_sale_event_id into v_event
    from private.email_outbox j
   where j.id = p_job_id and j.kind = 'host_sale' and j.status = 'sending' and j.lease_token = p_lease_token
     and j.lease_expires_at > clock_timestamp()
     for update;
  if not found then
    return 'lease_lost';
  end if;
  if exists (select 1 from private.host_sales s where s.job_id = p_job_id and s.send_started_at is not null) then
    return 'uncertain';
  end if;
  -- Taken by an earlier attempt, and too old by now.
  update private.host_sales s set job_id = null where s.job_id = p_job_id and s.sold_at <= now() - p_max_age;
  update private.host_sales s set job_id = p_job_id
   where s.event_id = v_event and s.job_id is null and s.sold_at > now() - p_max_age;
  return 'claimed';
end;
$$;

create function private.take_host_sale_allowance(
  p_user_id uuid, p_host_daily integer, p_free boolean, p_free_daily integer, p_daily integer
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_short text;
begin
  if p_user_id is null or p_host_daily is null or p_free is null or p_free_daily is null or p_daily is null then
    raise exception 'take_host_sale_allowance: a limit is missing';
  end if;
  begin
    if not private.take_rate_limit(p_user_id, 'host_sale_emails', p_host_daily, interval '24 hours') then
      return 'host';
    end if;
    if p_free and not private.take_platform_rate_limit('host_sale_free_emails_daily', p_free_daily, interval '1 day') then
      v_short := 'free';
    elsif not private.take_platform_rate_limit('host_sale_emails_daily', p_daily, interval '1 day') then
      v_short := 'platform';
    end if;
    if v_short is not null then
      -- Gives back what this call took: the email isn't going out.
      raise exception using errcode = 'P0H5A', message = 'over an allowance';
    end if;
  exception when sqlstate 'P0H5A' then
    return v_short;
  end;
  return 'ok';
end;
$$;

create function private.start_host_sale_email(p_job_id bigint, p_lease_token uuid, p_orders integer) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  perform 1
     from private.email_outbox j
     join public.events e on e.id = j.host_sale_event_id
     join public.organisers g on g.id = e.organiser_id
    where j.id = p_job_id and j.status = 'sending' and j.lease_token = p_lease_token
      and j.lease_expires_at > clock_timestamp() and g.status = 'approved'
      and not exists (select 1 from private.host_sale_email_opt_outs x where x.organiser_id = g.id)
      for update of j;
  if not found then
    return false;
  end if;
  if (select count(*) from private.host_sales s join public.orders o on o.id = s.order_id
       where s.job_id = p_job_id and o.status = 'paid') is distinct from p_orders then
    return false;
  end if;
  update private.host_sales s set send_started_at = clock_timestamp()
   where s.job_id = p_job_id and s.send_started_at is null;
  return found;
end;
$$;

create function private.release_host_sale_email(p_job_id bigint, p_lease_token uuid, p_final boolean) returns void
language sql
set search_path = ''
as $$
  update private.host_sales s
     set send_started_at = null,
         job_id = case when p_final then null else s.job_id end,
         refused = s.refused or p_final
   where s.job_id = p_job_id
     and exists (select 1 from private.email_outbox j
                  where j.id = p_job_id and j.status = 'sending' and j.lease_token = p_lease_token)
$$;

-- ---------------------------------------------------------------------------
-- The setting
-- ---------------------------------------------------------------------------

create function private.set_host_sale_emails(
  p_organiser_id uuid, p_user_id uuid, p_enabled boolean, p_limit integer, p_window interval
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_enabled boolean;
begin
  if p_enabled is null or p_limit is null or p_window is null then
    raise exception 'set_host_sale_emails: a setting or limit is missing';
  end if;
  -- One change at a time per organiser, without blocking checkouts (they only read this row).
  perform 1 from public.organisers o
    where o.id = p_organiser_id and o.owner_user_id = p_user_id and o.status = 'approved'
      for no key update;
  if not found then
    return 'not_approved';
  end if;
  v_enabled := not exists (select 1 from private.host_sale_email_opt_outs x where x.organiser_id = p_organiser_id);
  if v_enabled = p_enabled then
    return 'unchanged';
  end if;
  if not private.take_rate_limit(p_user_id, 'sale_email_settings', p_limit, p_window) then
    return 'rate_limited';
  end if;
  if p_enabled then
    delete from private.host_sale_email_opt_outs x where x.organiser_id = p_organiser_id;
  else
    insert into private.host_sale_email_opt_outs (organiser_id) values (p_organiser_id);
    -- What wasn't reported yet never will be, even if they're turned on again.
    delete from private.host_sales s
     using public.events e
     where e.organiser_id = p_organiser_id and s.event_id = e.id
       and (s.job_id is null
            or exists (select 1 from private.email_outbox j where j.id = s.job_id and j.status = 'pending'));
  end if;
  return 'updated';
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.record_host_sale() from public, anon, authenticated;
revoke all on function private.queue_host_sale_emails(integer, integer, interval, interval, integer, interval, text)
  from public, anon, authenticated;
revoke all on function private.lease_host_sale_job(text, interval, integer) from public, anon, authenticated;
revoke all on function private.claim_host_sales(bigint, uuid, interval) from public, anon, authenticated;
revoke all on function private.take_host_sale_allowance(uuid, integer, boolean, integer, integer)
  from public, anon, authenticated;
revoke all on function private.start_host_sale_email(bigint, uuid, integer) from public, anon, authenticated;
revoke all on function private.release_host_sale_email(bigint, uuid, boolean) from public, anon, authenticated;
revoke all on function private.set_host_sale_emails(uuid, uuid, boolean, integer, interval) from public, anon, authenticated;
