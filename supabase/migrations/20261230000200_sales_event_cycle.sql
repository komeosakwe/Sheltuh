-- Where someone in sales is around an event of their own (docs/architecture.md,
-- "Sales tracker"): private.sales_people gains the day of their next event as
-- we were told it, what it's called and where it's listed. The page works out
-- the rest (lib/sales.ts, eventCycle), with their account's published events
-- when they're linked to one. Once the day has passed it's their last event.
--
-- Needs 20261229000500. Without it, it stops before changing anything and says
-- what to do.
--
-- Access model as everywhere: private.sales_people keeps RLS on, with no
-- policies and no grants to anon or authenticated. Additive: three columns
-- with defaults, so the live code, which names its columns, carries on, and
-- every person keeps their values. One statement saves them
-- (lib/server/handlers/sales.ts), so there's no new function.
-- Reversible: drop the three columns (what they hold is lost).

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('private.sales_moves') is null then
    raise exception 'Nothing was changed. Run 20261229000500_sales_pipeline.sql first, then this again.';
  end if;
end;
$$;

alter table private.sales_people
  add column event_on date,
  add column event_name text not null default '' check (char_length(event_name) <= 200),
  add column event_link text not null default '' check (char_length(event_link) <= 500);
