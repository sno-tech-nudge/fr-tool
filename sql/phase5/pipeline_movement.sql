-- ============================================================================
-- Pipeline movement (quarterly review)
-- ============================================================================
-- movement = value now x weight now - value at start x weight at start
-- Weights are the team's own scale (0 / 40 / 80 / 100), kept apart from win %.
-- The start of a period is a saved copy of every deal (a snapshot), taken
-- automatically at 00:00 IST on 1 Apr, 1 Jul, 1 Oct and 1 Jan.
-- Idempotent; run block by block.

-- Block 1: movement weight per stage ---------------------------------------
alter table public.fr_pipeline_stages add column if not exists movement_weight_pct int;

update public.fr_pipeline_stages
set movement_weight_pct = case key
  when 'qualified'             then 40
  when 'proposal_in_progress'  then 40
  when 'proposal_sent'         then 40
  when 'decision_maker_buy_in' then 80
  when 'mou_negotiation'       then 80
  when 'closed_won'            then 100
  else 0 end
where movement_weight_pct is null;

alter table public.fr_pipeline_stages alter column movement_weight_pct set default 0;
alter table public.fr_pipeline_stages alter column movement_weight_pct set not null;

-- Block 2: snapshots --------------------------------------------------------
-- deal_key is the deal's id, or a name for test rows that are not real deals.
create table if not exists public.fr_pipeline_snapshots (
  id               uuid primary key default gen_random_uuid(),
  snapshot_date    date not null,
  deal_key         text not null,
  opportunity_id   uuid references public.fr_opportunities(id) on delete cascade,
  deal_name        text not null,
  organisation_id  uuid,
  org_name         text,
  stage_key        text,
  weight_pct       int not null default 0,
  amount_inr       numeric(16,2) not null default 0,
  capital_category text,
  deal_category    text,
  owner_user_id    uuid references public.employees(id),
  owner_name       text,
  is_test          boolean not null default false,
  created_at       timestamptz not null default now(),
  unique (snapshot_date, deal_key, is_test)
);
create index if not exists fr_pipeline_snapshots_date_idx
  on public.fr_pipeline_snapshots (is_test, snapshot_date);

alter table public.fr_pipeline_snapshots enable row level security;

-- Reading follows the deal itself, so confidential deals stay hidden.
drop policy if exists fr_pipeline_snapshots_select on public.fr_pipeline_snapshots;
create policy fr_pipeline_snapshots_select on public.fr_pipeline_snapshots
  for select using (
    public.is_fr_authorised()
    and (opportunity_id is null
         or exists (select 1 from public.fr_opportunities o where o.id = opportunity_id))
  );

drop policy if exists fr_pipeline_snapshots_write on public.fr_pipeline_snapshots;
create policy fr_pipeline_snapshots_write on public.fr_pipeline_snapshots
  for all using (public.is_fr_manager()) with check (public.is_fr_manager());

-- Block 3: take a snapshot --------------------------------------------------
-- Defaults to the start of the current quarter (IST). Re-running a date
-- refreshes it. The scheduler runs it with no signed-in user; anyone else
-- must be a manager.
create or replace function public.fr_take_pipeline_snapshot(p_date date default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_date, date_trunc('quarter', now() at time zone 'Asia/Kolkata')::date);
  v_n int;
begin
  if auth.uid() is not null and not public.is_fr_manager() then
    raise exception 'Only a manager can take a pipeline snapshot';
  end if;

  insert into fr_pipeline_snapshots
    (snapshot_date, deal_key, opportunity_id, deal_name, organisation_id, org_name, stage_key,
     weight_pct, amount_inr, capital_category, deal_category, owner_user_id, owner_name)
  select v_date, o.id::text, o.id, o.name, o.organisation_id, org.name, s.key,
         s.movement_weight_pct, coalesce(o.amount_inr, 0), o.capital_category,
         coalesce(o.deal_category, 'NBD'), o.owner_user_id, o.owner_name
  from fr_opportunities o
  join fr_pipeline_stages s on s.id = o.stage_id
  left join fr_organisations org on org.id = o.organisation_id
  where o.deleted_at is null
  on conflict (snapshot_date, deal_key, is_test) do update
    set stage_key = excluded.stage_key, weight_pct = excluded.weight_pct,
        amount_inr = excluded.amount_inr, capital_category = excluded.capital_category,
        deal_category = excluded.deal_category, owner_user_id = excluded.owner_user_id,
        owner_name = excluded.owner_name, deal_name = excluded.deal_name,
        org_name = excluded.org_name, created_at = now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.fr_take_pipeline_snapshot(date) from public, anon;
grant execute on function public.fr_take_pipeline_snapshot(date) to authenticated;

-- Block 4: schedule at 00:05 IST on the first day of each quarter ------------
-- 18:35 UTC on the last day of Mar, Jun, Sep and Dec. The date is passed so
-- the copy is filed under the new quarter, not the old one.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'fr-pipeline-snapshot') then
    perform cron.unschedule('fr-pipeline-snapshot');
  end if;
  perform cron.schedule('fr-pipeline-snapshot', '35 18 30,31 3,6,9,12 *',
    $job$select public.fr_take_pipeline_snapshot((now() at time zone 'Asia/Kolkata')::date)
         where extract(day from (now() at time zone 'Asia/Kolkata')) = 1$job$);
end $$;

-- Block 5: a starting point for this quarter (1 Oct 2026), from today's data -
select public.fr_take_pipeline_snapshot(date '2026-10-01') as deals_saved;

-- Block 6: movement for a period ---------------------------------------------
-- p_from: first day of the period. p_to: the day after it ends.
-- Start = the latest snapshot on or before p_from. End = live deals while the
-- period is still running, else the latest snapshot on or before p_to.
-- Weights come from today's stage settings, so changing a weight re-weighs
-- both ends alike. One JSON value back, so the 1,000-row cap does not apply.
create or replace function public.fr_pipeline_movement(
  p_from date,
  p_to date,
  p_deal_category text default null,
  p_capital_category text default null,
  p_owner uuid default null,
  p_test boolean default false
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  d_start date;
  d_end   date;
  v_live  boolean;
  v_rows  jsonb;
begin
  if not public.is_fr_authorised() then
    raise exception 'Not authorised';
  end if;

  select max(snapshot_date) into d_start
  from fr_pipeline_snapshots where is_test = p_test and snapshot_date <= p_from;

  v_live := not p_test and p_to > current_date;
  if not v_live then
    select max(snapshot_date) into d_end
    from fr_pipeline_snapshots
    where is_test = p_test and snapshot_date <= p_to
      and snapshot_date > coalesce(d_start, date '1900-01-01');
  end if;

  with w as (
    select key, movement_weight_pct as pct from fr_pipeline_stages
  ),
  s as (
    select p.deal_key, p.opportunity_id, p.deal_name, p.org_name, p.stage_key,
           coalesce(w.pct, p.weight_pct) as weight, p.amount_inr as amount,
           p.capital_category, p.deal_category, p.owner_user_id, p.owner_name
    from fr_pipeline_snapshots p left join w on w.key = p.stage_key
    where p.is_test = p_test and p.snapshot_date = d_start
  ),
  e as (
    select p.deal_key, p.opportunity_id, p.deal_name, p.org_name, p.stage_key,
           coalesce(w.pct, p.weight_pct) as weight, p.amount_inr as amount,
           p.capital_category, p.deal_category, p.owner_user_id, p.owner_name
    from fr_pipeline_snapshots p left join w on w.key = p.stage_key
    where not v_live and p.is_test = p_test and p.snapshot_date = d_end
    union all
    select o.id::text, o.id, o.name, org.name, st.key,
           st.movement_weight_pct, coalesce(o.amount_inr, 0),
           o.capital_category, coalesce(o.deal_category, 'NBD'), o.owner_user_id, o.owner_name
    from fr_opportunities o
    join fr_pipeline_stages st on st.id = o.stage_id
    left join fr_organisations org on org.id = o.organisation_id
    where v_live and o.deleted_at is null
  ),
  j as (
    select coalesce(e.deal_key, s.deal_key) as deal_key,
           coalesce(e.opportunity_id, s.opportunity_id) as opportunity_id,
           coalesce(e.deal_name, s.deal_name) as deal_name,
           coalesce(e.org_name, s.org_name) as org_name,
           s.stage_key as stage_start, e.stage_key as stage_end,
           s.weight as w_start, e.weight as w_end,
           s.amount as v_start, e.amount as v_end,
           coalesce(e.capital_category, s.capital_category) as capital_category,
           coalesce(e.deal_category, s.deal_category) as deal_category,
           coalesce(e.owner_user_id, s.owner_user_id) as owner_user_id,
           coalesce(e.owner_name, s.owner_name) as owner_name,
           s.deal_key is not null as in_start,
           e.deal_key is not null as in_end
    from s full join e on e.deal_key = s.deal_key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', deal_key, 'id', opportunity_id, 'name', deal_name, 'org', org_name,
           'stage_start', stage_start, 'stage_end', stage_end,
           'w_start', w_start, 'w_end', w_end, 'v_start', v_start, 'v_end', v_end,
           'category', capital_category, 'track', deal_category, 'owner', owner_name,
           'in_start', in_start, 'in_end', in_end,
           'movement', coalesce(v_end * w_end, 0) / 100.0 - coalesce(v_start * w_start, 0) / 100.0)
         order by abs(coalesce(v_end * w_end, 0) - coalesce(v_start * w_start, 0)) desc), '[]'::jsonb)
  into v_rows
  from j
  where (p_deal_category is null or deal_category = p_deal_category)
    and (p_capital_category is null or capital_category = p_capital_category)
    and (p_owner is null or owner_user_id = p_owner)
    -- Deals already won or lost before the period began are history, not movement.
    and not (coalesce(stage_start, '') in ('closed_won', 'closed_lost')
             and coalesce(stage_end, stage_start) = stage_start);

  return jsonb_build_object(
    'start_date', d_start,
    'end_date', case when v_live then current_date else d_end end,
    'live', v_live,
    'rows', v_rows
  );
end;
$$;

revoke all on function public.fr_pipeline_movement(date, date, text, text, uuid, boolean) from public, anon;
grant execute on function public.fr_pipeline_movement(date, date, text, text, uuid, boolean) to authenticated;

-- (The dashboard settings table that used to be block 7 is in dashboard_prefs.sql.)

-- Block 7: check --------------------------------------------------------------
select key, movement_weight_pct from public.fr_pipeline_stages order by sort_order;
select snapshot_date, is_test, count(*) from public.fr_pipeline_snapshots group by 1, 2 order by 1;
select jobname, schedule from cron.job where jobname = 'fr-pipeline-snapshot';
