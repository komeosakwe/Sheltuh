-- Sale emails for hosts: an email to an event's host when an order for it is
-- paid or a free booking is confirmed (docs/architecture.md, "Sale emails").
--
-- Sorts after 20261219000400_live_edit_log_digest.sql. Needs the outbox as
-- last changed by 20261203000000_ticket_transfers.sql, and
-- private.take_rate_limit.
--
--   * private.host_sales: one row per order that became paid from now on, for
--     an approved organiser with an account that hasn't turned sale emails
--     off. Ids and times only: no buyer, no amount. The primary key (the
--     order) is what makes each sale reported at most once. `job_id` is the
--     outbox job that reports it (null: waiting; not a foreign key, because
--     private.purge_operational_data deletes sent jobs after 90 days and a
--     purge must never make a sale waiting again). `send_started_at` is set
--     straight before the mail provider is called, and cleared only if the
--     provider refused the message. `event_id` is the order's own and has no
--     foreign key of its own, so recording a sale takes no lock beyond the
--     order row the payment already holds; the row goes with its order.
--   * Trigger orders_host_sale on public.orders: records the sale in the
--     transaction that makes the order paid, whichever path did it. One
--     insert, no email and no outbox write. It never fails the payment: an
--     error is caught and reported as a warning with its SQLSTATE only. An
--     order paid before this migration has no row, so it is never emailed.
--   * private.host_sale_email_opt_outs: the organisers who turned these
--     emails off (on by default: no row).
--   * private.email_outbox.host_sale_event_id and kind `host_sale`: the job
--     for an event's waiting sales, at most one pending or being sent per
--     event (partial unique index). The outbox's two kind checks are wrapped,
--     not retyped: `host_sale` has its own rule, and every other kind keeps
--     whatever rule the database has now, plus host_sale_event_id null. So
--     this file is safe to run after another that adds a kind; a later file
--     that retypes the checks must include `host_sale`.
--     private.lease_outbox_jobs is not changed: it leases a kind outside its
--     allowlist only when asked for it by name, so an app release that can't
--     send this kind never takes one.
--   * private.queue_host_sale_emails(limit, window, daily, order): queues a
--     job for each event (or only the given order's) with waiting sales and
--     none queued. Due now, or `window` after the event's last sale email,
--     or, once `daily` have gone out in 24 hours, when the oldest of those is
--     24 hours old. Sales made meanwhile wait for the same job: that is the
--     grouping. Called after a checkout's response and by the email cron.
--   * private.claim_host_sales(job, lease): the worker holding the job's
--     lease takes every waiting sale of its event: 'claimed', 'lease_lost',
--     or 'uncertain' (an earlier attempt called the provider and never said
--     how it went: it may have been delivered, so it isn't sent again).
--   * private.start_host_sale_email(job, lease, orders): the last check
--     before the provider: the lease is held and in date, the organiser is
--     still approved with these emails on, and as many of the job's orders
--     are still paid as the email says. Marks the sales as started.
--   * private.release_host_sale_email(job, lease): clears that mark after a
--     refused send, so the job's retry may send.
--   * private.set_host_sale_emails(organiser, user, on, limit, window): the
--     setting (PUT /api/organisers/me/sale-emails).
--
-- Indexes: host_sales_waiting_idx (the queueing and the claim),
-- host_sales_job_idx (a job's sales), email_outbox_host_sale_active_key (one
-- live job per event) and email_outbox_host_sale_sent_idx (an event's last
-- emails, for the window and the ceiling).
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated, every function's execute revoked from PUBLIC and its
-- search_path pinned. No security definer.
--
-- Additive: the previous app never calls these functions or leases this kind,
-- and the new app works without this file (no sale emails, and the setting
-- isn't shown). Reversible, not destructive: in one transaction, drop the
-- trigger orders_host_sale, delete the `host_sale` jobs, restore the outbox's
-- two kind checks as the last file before this one left them, drop the six
-- functions, the column email_outbox.host_sale_event_id and the two tables.
-- That forgets who turned the emails off.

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
  constraint host_sales_started_has_job check (send_started_at is null or job_id is not null)
);

create index host_sales_waiting_idx on private.host_sales (event_id, sold_at) where job_id is null;
create index host_sales_job_idx on private.host_sales (job_id) where job_id is not null;

alter table private.host_sales enable row level security;
revoke all on private.host_sales from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The outbox
-- ---------------------------------------------------------------------------

alter table private.email_outbox
  add column host_sale_event_id uuid references public.events (id) on delete cascade;

do $$
declare
  v_kinds text;
  v_keys text;
begin
  select pg_get_expr(c.conbin, c.conrelid) into strict v_kinds from pg_constraint c
   where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_check';
  select pg_get_expr(c.conbin, c.conrelid) into strict v_keys from pg_constraint c
   where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_key';
  execute format(
    $sql$alter table private.email_outbox
      drop constraint email_outbox_kind_check,
      add constraint email_outbox_kind_check check (kind = 'host_sale' or (%s)),
      drop constraint email_outbox_kind_key,
      add constraint email_outbox_kind_key check (
        case when kind = 'host_sale'
             then host_sale_event_id is not null and order_id is null and waitlist_entry_id is null
                  and follow_id is null and event_id is null and organiser_id is null
                  and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                  and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
             else host_sale_event_id is null and (%s) end)$sql$,
    v_kinds, v_keys);
end;
$$;

-- At most one job per event waiting or being sent.
create unique index email_outbox_host_sale_active_key on private.email_outbox (host_sale_event_id)
  where host_sale_event_id is not null and status in ('pending', 'sending');
create index email_outbox_host_sale_sent_idx on private.email_outbox (host_sale_event_id, sent_at desc)
  where host_sale_event_id is not null and status = 'sent';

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
  p_limit integer, p_window interval, p_daily integer, p_order_id text default null
) returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_queued integer;
begin
  if p_limit is null or p_window is null or p_daily is null or p_daily < 1 then
    raise exception 'queue_host_sale_emails: a limit or window is missing or out of range';
  end if;
  with waiting as (
    select s.event_id, min(s.sold_at) as first_sale
      from private.host_sales s
     where s.job_id is null
       and (p_order_id is null
            or s.event_id = (select h.event_id from private.host_sales h where h.order_id = p_order_id))
       and not exists (select 1 from private.email_outbox j
                        where j.host_sale_event_id = s.event_id and j.status in ('pending', 'sending'))
     group by s.event_id
     order by min(s.sold_at), s.event_id
     limit p_limit
  ),
  made as (
    insert into private.email_outbox (kind, host_sale_event_id, next_attempt_at)
    select 'host_sale', w.event_id,
           -- greatest() ignores nulls: no earlier email, no wait.
           greatest(
             now(),
             (select max(j.sent_at) from private.email_outbox j
               where j.host_sale_event_id = w.event_id and j.status = 'sent') + p_window,
             (select j.sent_at from private.email_outbox j
               where j.host_sale_event_id = w.event_id and j.status = 'sent'
               order by j.sent_at desc offset p_daily - 1 limit 1) + interval '24 hours')
      from waiting w
    on conflict (host_sale_event_id) where host_sale_event_id is not null and status in ('pending', 'sending')
    do nothing
    returning 1
  )
  select count(*)::integer into v_queued from made;
  return v_queued;
end;
$$;

create function private.claim_host_sales(p_job_id bigint, p_lease_token uuid) returns text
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
  update private.host_sales s set job_id = p_job_id where s.event_id = v_event and s.job_id is null;
  return 'claimed';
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

create function private.release_host_sale_email(p_job_id bigint, p_lease_token uuid) returns void
language sql
set search_path = ''
as $$
  update private.host_sales s set send_started_at = null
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
  end if;
  return 'updated';
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.record_host_sale() from public, anon, authenticated;
revoke all on function private.queue_host_sale_emails(integer, interval, integer, text) from public, anon, authenticated;
revoke all on function private.claim_host_sales(bigint, uuid) from public, anon, authenticated;
revoke all on function private.start_host_sale_email(bigint, uuid, integer) from public, anon, authenticated;
revoke all on function private.release_host_sale_email(bigint, uuid) from public, anon, authenticated;
revoke all on function private.set_host_sale_emails(uuid, uuid, boolean, integer, interval) from public, anon, authenticated;
