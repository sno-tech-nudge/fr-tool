-- ============================================================================
-- Grants: owner as a name (same model as deals and companies)
-- ============================================================================
-- fr_grants.owner_name is the owner the app shows: a person in the tool or a
-- former owner's name. owner_user_id stays the account the grant sits with
-- (access, reminders, Home collections):
--   * name matches one active person  -> that person
--   * any other name                  -> whoever typed it
--   * owner_user_id changed alone     -> the name follows it
-- Existing grants take their owner from their deal: the deal's PM owner if
-- set, otherwise the deal's owner name. Idempotent; run block by block.

-- Block 1: the column ------------------------------------------------------
alter table public.fr_grants add column if not exists owner_name text;
create index if not exists fr_grants_owner_name_idx on public.fr_grants (owner_name);

-- Block 2: keep the name and the account in step ---------------------------
create or replace function public.fr_grant_owner_name()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if current_setting('fr.owner_name_as_is', true) = 'on' then return new; end if;

  new.owner_name := nullif(btrim(new.owner_name), '');

  if tg_op = 'UPDATE' and new.owner_name is not distinct from old.owner_name
     and new.owner_user_id is distinct from old.owner_user_id then
    new.owner_name := (select e.name from employees e where e.id = new.owner_user_id);
  elsif new.owner_name is null then
    new.owner_name := (select e.name from employees e where e.id = new.owner_user_id);
  elsif tg_op = 'INSERT' or new.owner_name is distinct from old.owner_name then
    select array_agg(e.id) into v_ids from employees e
    where e.is_active and lower(btrim(e.name)) = lower(new.owner_name);
    if coalesce(array_length(v_ids, 1), 0) = 1 then
      new.owner_user_id := v_ids[1];
      new.owner_name := (select e.name from employees e where e.id = v_ids[1]);
    else
      new.owner_user_id := coalesce(public.fr_current_employee_id(), new.owner_user_id);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_fr_grant_owner_name on public.fr_grants;
create trigger trg_fr_grant_owner_name
  before insert or update on public.fr_grants
  for each row execute function public.fr_grant_owner_name();

-- Block 3: fill every grant from its deal ------------------------------------
-- PM owner first (the team's rule after a win), else the deal's owner name.
-- Where that name is one active person, the grant moves to them; otherwise it
-- stays on the account it sits with today. Grants with no deal keep the name
-- of the person they sit with.
do $$
begin
  perform set_config('fr.owner_name_as_is', 'on', true);

  with src as (
    select g.id,
           coalesce(pm.name, nullif(btrim(o.owner_name), ''), ow.name) as name,
           o.pm_owner_user_id
    from fr_grants g
    join fr_opportunities o on o.id = g.opportunity_id
    left join employees pm  on pm.id = o.pm_owner_user_id
    left join employees ow  on ow.id = o.owner_user_id
    where g.deleted_at is null
  ),
  matched as (
    select s.id, s.name,
           coalesce(s.pm_owner_user_id,
                    (select case when count(*) = 1 then (array_agg(e.id))[1] end
                     from employees e
                     where e.is_active and lower(btrim(e.name)) = lower(s.name))) as person
    from src s
    where s.name is not null
  )
  update fr_grants g
  set owner_name = m.name,
      owner_user_id = coalesce(m.person, g.owner_user_id)
  from matched m
  where g.id = m.id;

  update fr_grants g
  set owner_name = e.name
  from employees e
  where e.id = g.owner_user_id and g.owner_name is null;
end $$;

-- Block 4: the grant view shows the name ------------------------------------
-- Same columns in the same order; only owner_name changes.
create or replace view public.v_fr_grant_facts with (security_invoker = on) as
with received as (
  select t.grant_id,
         sum(r.amount_inr) filter (where r.confirmed_by_finance)     as received_inr,
         sum(r.amount_inr) filter (where not r.confirmed_by_finance) as awaiting_inr
  from public.fr_tranches t
  join public.fr_remittances r on r.tranche_id = t.id
  where r.deleted_at is null
  group by t.grant_id
)
select
  g.id,
  g.opportunity_id,
  g.organisation_id,
  org.name                                as org_name,
  org.donor_type,
  g.agreement_number,
  g.capital_category,
  g.total_value_inr,
  coalesce(rc.received_inr, 0)            as received_inr,
  greatest(g.total_value_inr - coalesce(rc.received_inr, 0), 0)
                                          as outstanding_inr,
  case
    when coalesce(g.total_value_inr, 0) = 0 then 0
    else round(coalesce(rc.received_inr, 0) * 100.0 / g.total_value_inr, 2)
  end                                     as collection_pct,
  g.is_fcra,
  g.is_multi_year,
  g.signed_date,
  g.start_date,
  g.end_date,
  public.fr_fiscal_year(g.signed_date)    as signed_fiscal_year,
  public.fr_fiscal_year(g.end_date)       as ending_fiscal_year,
  g.status,
  g.owner_user_id,
  coalesce(nullif(g.owner_name, ''), e.name) as owner_name,
  b.label                                 as bank_label,
  -- Recorded but not yet confirmed by finance; not part of received_inr.
  coalesce(rc.awaiting_inr, 0)            as awaiting_inr
from public.fr_grants g
left join public.fr_organisations org on org.id = g.organisation_id
left join received rc                 on rc.grant_id = g.id
left join public.employees e          on e.id = g.owner_user_id
left join public.fr_bank_accounts b   on b.id = g.bank_account_id
where g.deleted_at is null;

-- Block 5: owner names for the Grants filter (aggregated here) ---------------
create or replace view public.fr_grant_owner_names with (security_invoker = on) as
select owner_name as name, count(*) as grants
from public.fr_grants
where deleted_at is null and owner_name is not null
group by owner_name;

-- Block 6: check ---------------------------------------------------------------
select owner_name, count(*) as grants
from public.fr_grants where deleted_at is null
group by owner_name order by grants desc limit 20;
