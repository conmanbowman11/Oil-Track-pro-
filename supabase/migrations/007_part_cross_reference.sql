-- =====================================================================
-- OilTrack Pro: Parts cross reference
-- Paste this whole file into Supabase > SQL Editor > New query > Run
--
-- Lets you link the same filter from different brands (CAT, John Deere,
-- Donaldson, Baldwin, ...) so you can see them side by side and pick
-- the cheaper one. Parts that share the same "xref_group" are
-- cross references of each other.
--
-- Safe: adds one empty column. Does not change prices or any other
-- data. Safe to run more than once.
-- =====================================================================

begin;

alter table public.parts_catalog
  add column if not exists xref_group uuid;

create index if not exists idx_parts_xref_group
  on public.parts_catalog(xref_group) where xref_group is not null;

notify pgrst, 'reload schema';

commit;

-- CHECK: should show 1 row: parts_catalog | xref_group
select table_name, column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'parts_catalog' and column_name = 'xref_group';
