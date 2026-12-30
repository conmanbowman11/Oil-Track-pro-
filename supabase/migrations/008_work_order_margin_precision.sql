-- =====================================================================
-- OilTrack Pro: Make room for large profit margins on work orders
-- Paste this whole file into Supabase > SQL Editor > New query > Run
--
-- Fixes "numeric field overflow" when a job has labor but very little
-- cost (for example, the customer supplies the filters and the only
-- cost is oil). The margin percent can go over 999.99.
--
-- Safe: only makes one column bigger. Does not change or delete any
-- existing data. Safe to run more than once. All-or-nothing: it stops
-- without changing anything if the column is not what we expect.
-- =====================================================================

begin;

do $$
declare
  p integer;
  s integer;
  t text;
begin
  select data_type, numeric_precision, numeric_scale into t, p, s
  from information_schema.columns
  where table_schema = 'public' and table_name = 'work_orders'
    and column_name = 'profit_margin_percent';

  if t is null then
    raise exception 'Nothing changed: work_orders.profit_margin_percent was not found.';
  elsif t <> 'numeric' or p is null then
    raise exception 'Nothing changed: profit_margin_percent has no size limit (type %), so it is not what overflows.', t;
  elsif s > 2 then
    raise exception 'Nothing changed: profit_margin_percent is numeric(%,%), and numeric(10,2) would round existing data.', p, s;
  elsif p - s >= 8 then
    raise notice 'Already big enough: numeric(%,%). Nothing to do.', p, s;
  else
    alter table public.work_orders
      alter column profit_margin_percent type numeric(10,2);
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

-- CHECK: should show 1 row: profit_margin_percent | 10 | 2
select column_name, numeric_precision, numeric_scale
from information_schema.columns
where table_schema = 'public' and table_name = 'work_orders'
  and column_name = 'profit_margin_percent';
