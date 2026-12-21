-- Deal priority: P0 (highest), P1, P2, set by the deal's owner. Blank until picked.
-- Idempotent.
alter table public.fr_opportunities add column if not exists priority text;
alter table public.fr_opportunities drop constraint if exists fr_opportunities_priority_check;
alter table public.fr_opportunities add constraint fr_opportunities_priority_check
  check (priority is null or priority in ('P0', 'P1', 'P2'));
create index if not exists fr_opportunities_priority_idx on public.fr_opportunities (priority);

-- Check: select priority, count(*) from public.fr_opportunities group by 1;  -- all null to start
