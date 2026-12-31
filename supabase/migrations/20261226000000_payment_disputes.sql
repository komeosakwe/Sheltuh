-- Card disputes on record (docs/architecture.md, "Payment checks and alerts"):
-- a dispute the webhook has emailed the admins about is also a payment
-- exception, so it stays on GET /api/admin/payment-exceptions until it's
-- decided and dealt with.
--
--   * payment_exceptions_kind_check also allows 'payment_dispute', keyed on
--     its order like the other kinds without a refund (one open per order:
--     payment_exceptions_open_order_key).
--   * private.record_payment_dispute(order, payment intent, dispute id,
--     event id, event time, won, details) returns text:
--       'opened'     a new exception, open until an admin resolves it or the
--                    dispute is won;
--       'updated'    the open one has the newer event's details;
--       'resolved'   the dispute was won or withdrawn: resolved
--                    automatically (a dispute first heard of when won is
--                    written already resolved, so an earlier event delivered
--                    late can't open it);
--       'stale'      an older event than the one applied: nothing changed;
--       'unchanged'  already resolved, or another dispute of the same order
--                    is open: nothing changed;
--       'not_found'  no such order.
--     It locks the order row first, as the other payment functions do, so two
--     events of one dispute can't race. It writes nothing but the exception:
--     no order, ticket, transfer or refund, and no email job (the webhook
--     sends its own email, which has the date to answer by).
--     `details` holds amounts, short codes and Stripe's dispute id only.
--
-- Access model as everywhere: search_path pinned, not security definer,
-- execute revoked from PUBLIC, anon and authenticated. No new table or index
-- (payment_exceptions_order_idx serves the lookup).
--
-- Additive: the previous app never writes the kind, and the new app works
-- without this file (it sends the email and skips the record).
-- Reversible, not destructive: drop private.record_payment_dispute, delete or
-- relabel any 'payment_dispute' rows (export them first), and restore the
-- check from 20261119000000_delayed_payouts.sql.

alter table private.payment_exceptions
  drop constraint payment_exceptions_kind_check,
  add constraint payment_exceptions_kind_check
    check (kind in ('refund_not_completed', 'partial_refund', 'manual_refund_required', 'amount_mismatch',
                    'transfer_failed', 'transfer_reversal_required', 'payment_dispute'));

create function private.record_payment_dispute(
  p_order_id text, p_payment_intent_id text, p_dispute_id text, p_event_id text, p_event_created timestamptz,
  p_won boolean, p_details jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_ex private.payment_exceptions;
  v_details jsonb;
  v_note constant text := 'The dispute was closed in our favour.';
begin
  if p_order_id is null or p_dispute_id is null or char_length(p_dispute_id) not between 1 and 255
     or p_event_created is null or p_won is null
     or jsonb_typeof(coalesce(p_details, '{}'::jsonb)) <> 'object' then
    raise exception 'record_payment_dispute: invalid arguments' using errcode = '22023';
  end if;
  v_details := coalesce(p_details, '{}'::jsonb) || jsonb_build_object('disputeId', p_dispute_id);

  perform 1 from public.orders o where o.id = p_order_id for update;
  if not found then
    return 'not_found';
  end if;

  select * into v_ex from private.payment_exceptions e
   where e.order_id = p_order_id and e.kind = 'payment_dispute' and e.details ->> 'disputeId' = p_dispute_id
   order by e.opened_at desc, e.id
   limit 1
     for update;

  if found then
    if p_event_created < v_ex.last_event_at then
      return 'stale';
    end if;
    if v_ex.status <> 'open' then
      return 'unchanged';
    end if;
    update private.payment_exceptions e
       set details = e.details || v_details,
           stripe_event_id = coalesce(p_event_id, e.stripe_event_id),
           last_event_at = p_event_created,
           status = case when p_won then 'resolved' else 'open' end,
           resolved_at = case when p_won then now() end,
           resolution = case when p_won then 'auto' end,
           resolution_note = case when p_won then v_note end
     where e.id = v_ex.id;
    return case when p_won then 'resolved' else 'updated' end;
  end if;

  insert into private.payment_exceptions
    (kind, order_id, payment_intent_id, stripe_event_id, last_event_at, details, alerted_at,
     status, resolved_at, resolution, resolution_note)
  values
    ('payment_dispute', p_order_id, p_payment_intent_id, p_event_id, p_event_created, v_details, now(),
     case when p_won then 'resolved' else 'open' end,
     case when p_won then now() end,
     case when p_won then 'auto' end,
     case when p_won then v_note end)
  on conflict do nothing;
  if not found then
    return 'unchanged';
  end if;
  return case when p_won then 'resolved' else 'opened' end;
end;
$$;

revoke all on function private.record_payment_dispute(text, text, text, text, timestamptz, boolean, jsonb)
  from public, anon, authenticated;
