-- Unpaid checkouts: the name and email typed into a card checkout that was
-- never paid are cleared after a set period (the app passes it:
-- lib/server/handlers/unpaid-details.ts, 30 days). The order itself stays,
-- with what was chosen and its amounts, so counts and support still work.
--
--   * private.clear_unpaid_order_details(p_older_than interval, p_limit
--     integer) returns integer, the number of orders cleared: buyer_email,
--     buyer_email_key, buyer_name and details_notice_at set to null, the
--     oldest first, at most p_limit a call. Refuses a period under 7 days, so
--     a slip can't clear orders that are still being settled.
--     Only orders with no sign of money: a card order (total_cents > 0) with
--     no Stripe payment recorded, no refund, and no payment exception, that is
--     either 'failed', or 'pending' with a test-mode checkout (cs_test_...)
--     the sweep has given up on (private.checkout_expiry_checks: last_outcome
--     'missing' and no next check), where no money can have moved. Any other
--     pending order is left alone, a live checkout Stripe couldn't find
--     included: that alone doesn't prove nobody paid. Paid, refunded and
--     oversold orders are never touched, nor free ones (their unconfirmed
--     bookings are deleted by private.purge_operational_data). A row another
--     transaction holds is skipped until the next call.
--   * orders_unpaid_details_idx (created_at), partial on the same rows: the
--     sweep runs every hour and would otherwise read every order. An order
--     leaves it when it's cleared or paid, so it only holds the last month's
--     unpaid card checkouts and the few pending ones left alone.
--
-- A function of its own rather than part of private.purge_operational_data,
-- which other changes redefine; the app's checkout sweep calls it, so there's
-- no database job to schedule.
--
-- Access model as everywhere: search_path pinned, not security definer,
-- execute revoked from PUBLIC, anon and authenticated.
--
-- Plain `create index`: order writes wait while it builds (moments, at this
-- size); run it outside peak sales.
--
-- Additive: this file changes no data, and the new app works without it (it
-- skips the step). Reversible: drop the function and the index. What the
-- function clears once the app calls it can't be brought back: that is its
-- purpose.

create index orders_unpaid_details_idx on public.orders (created_at)
  where status in ('failed', 'pending') and total_cents > 0 and stripe_payment_intent_id is null
    and (buyer_email is not null or buyer_name is not null);

create function private.clear_unpaid_order_details(p_older_than interval, p_limit integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_cleared integer;
begin
  if p_older_than is null or p_older_than < interval '7 days' or p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'clear_unpaid_order_details: invalid arguments' using errcode = '22023';
  end if;
  with due as (
    select o.id
      from public.orders o
     where o.status in ('failed', 'pending') and o.total_cents > 0 and o.stripe_payment_intent_id is null
       and (o.buyer_email is not null or o.buyer_name is not null)
       and o.created_at < now() - p_older_than
       and o.stripe_refund_id is null
       and (o.status = 'failed'
            or (starts_with(o.stripe_checkout_session_id, 'cs_test_')
                and exists (select 1 from private.checkout_expiry_checks c
                             where c.order_id = o.id and c.last_outcome = 'missing' and c.next_check_at is null)))
       and not exists (select 1 from private.payment_exceptions e where e.order_id = o.id)
     order by o.created_at, o.id
     limit p_limit
       for update of o skip locked
  )
  update public.orders o
     set buyer_email = null, buyer_email_key = null, buyer_name = null, details_notice_at = null
    from due
   where o.id = due.id;
  get diagnostics v_cleared = row_count;
  return v_cleared;
end;
$$;

revoke all on function private.clear_unpaid_order_details(interval, integer) from public, anon, authenticated;
