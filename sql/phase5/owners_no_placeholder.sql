-- ============================================================================
-- Owners: a name, and an account only when that name is a person in the tool
-- ============================================================================
-- Deals, companies, contacts and grants each show an owner name. The account
-- behind it (owner_user_id / relationship_owner_user_id) is now:
--   * the person whose name it is, when that name is one active team member
--   * nobody (null), for anyone else: a former owner, a shared Zoho login
-- No record sits with a placeholder (super admin, Devadas) or with someone
-- it was handed to for testing. Zoho records go back to their Zoho owners.
-- Records with no account give reminders to no one; managers still see them.
-- Idempotent; run block by block.

-- Block 1: an owner account is no longer required -----------------------------
alter table public.fr_opportunities alter column owner_user_id drop not null;
alter table public.fr_grants        alter column owner_user_id drop not null;

-- Block 2: the name decides the account (deals, companies, grants, contacts) -
-- A name that is one active person sets the account to them; any other name
-- clears it. Changing only the account makes the name follow it.
create or replace function public.fr_deal_owner_name()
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
      new.owner_user_id := null;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.fr_org_owner_name()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if current_setting('fr.owner_name_as_is', true) = 'on' then return new; end if;
  new.relationship_owner_name := nullif(btrim(new.relationship_owner_name), '');
  if tg_op = 'UPDATE' and new.relationship_owner_name is not distinct from old.relationship_owner_name
     and new.relationship_owner_user_id is distinct from old.relationship_owner_user_id then
    new.relationship_owner_name := (select e.name from employees e where e.id = new.relationship_owner_user_id);
  elsif new.relationship_owner_name is null then
    new.relationship_owner_name := (select e.name from employees e where e.id = new.relationship_owner_user_id);
  elsif tg_op = 'INSERT' or new.relationship_owner_name is distinct from old.relationship_owner_name then
    select array_agg(e.id) into v_ids from employees e
    where e.is_active and lower(btrim(e.name)) = lower(new.relationship_owner_name);
    if coalesce(array_length(v_ids, 1), 0) = 1 then
      new.relationship_owner_user_id := v_ids[1];
      new.relationship_owner_name := (select e.name from employees e where e.id = v_ids[1]);
    else
      new.relationship_owner_user_id := null;
    end if;
  end if;
  return new;
end;
$$;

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
      new.owner_user_id := null;
    end if;
  end if;
  return new;
end;
$$;

-- Contacts get the same rule (they had a name but no trigger).
create or replace function public.fr_contact_owner_name()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if current_setting('fr.owner_name_as_is', true) = 'on' then return new; end if;
  new.relationship_owner_name := nullif(btrim(new.relationship_owner_name), '');
  if tg_op = 'UPDATE' and new.relationship_owner_name is not distinct from old.relationship_owner_name
     and new.relationship_owner_user_id is distinct from old.relationship_owner_user_id then
    new.relationship_owner_name := (select e.name from employees e where e.id = new.relationship_owner_user_id);
  elsif new.relationship_owner_name is null then
    new.relationship_owner_name := (select e.name from employees e where e.id = new.relationship_owner_user_id);
  elsif tg_op = 'INSERT' or new.relationship_owner_name is distinct from old.relationship_owner_name then
    select array_agg(e.id) into v_ids from employees e
    where e.is_active and lower(btrim(e.name)) = lower(new.relationship_owner_name);
    if coalesce(array_length(v_ids, 1), 0) = 1 then
      new.relationship_owner_user_id := v_ids[1];
      new.relationship_owner_name := (select e.name from employees e where e.id = v_ids[1]);
    else
      new.relationship_owner_user_id := null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_fr_contact_owner_name on public.fr_contacts;
create trigger trg_fr_contact_owner_name
  before insert or update on public.fr_contacts
  for each row execute function public.fr_contact_owner_name();

-- Block 3: put every record right ----------------------------------------------
do $$
begin
  perform set_config('fr.owner_name_as_is', 'on', true);

  -- Zoho deals: back to their Zoho owner (undoes testing hand-overs).
  update fr_opportunities o
  set owner_name = coalesce(e.name, z.zoho_owner)
  from fr_zoho_owners z
  left join fr_zoho_owner_map m on m.zoho_owner = z.zoho_owner and m.employee_id is not null
  left join employees e on e.id = m.employee_id
  where z.kind = 'deal' and o.external_ref = 'zoho_deal:' || z.zoho_id
    and z.zoho_owner is not null and o.deleted_at is null;

  -- Every deal, company, contact: the account is the named person, or none.
  update fr_opportunities o
  set owner_user_id = (select case when count(*) = 1 then (array_agg(e.id))[1] end
                       from employees e where e.is_active and lower(btrim(e.name)) = lower(btrim(o.owner_name)))
  where o.deleted_at is null;

  update fr_organisations g
  set relationship_owner_user_id = (select case when count(*) = 1 then (array_agg(e.id))[1] end
                                    from employees e where e.is_active
                                      and lower(btrim(e.name)) = lower(btrim(g.relationship_owner_name)))
  where g.deleted_at is null;

  update fr_contacts c
  set relationship_owner_user_id = (select case when count(*) = 1 then (array_agg(e.id))[1] end
                                    from employees e where e.is_active
                                      and lower(btrim(e.name)) = lower(btrim(c.relationship_owner_name)))
  where c.deleted_at is null;

  -- Grants: the deal's PM owner, else the deal's owner name; the account is
  -- that person, or none. A grant with no deal keeps its name.
  update fr_grants g
  set owner_name = coalesce(pm.name, nullif(btrim(o.owner_name), ''), g.owner_name)
  from fr_opportunities o
  left join employees pm on pm.id = o.pm_owner_user_id
  where o.id = g.opportunity_id and g.deleted_at is null;

  update fr_grants g
  set owner_user_id = (select case when count(*) = 1 then (array_agg(e.id))[1] end
                       from employees e where e.is_active and lower(btrim(e.name)) = lower(btrim(g.owner_name)))
  where g.deleted_at is null;

  -- The one collaborator added while testing (on the "test" deal).
  delete from fr_opportunity_collaborators c
  using fr_opportunities o, fr_organisations org
  where o.id = c.opportunity_id and org.id = o.organisation_id and lower(btrim(org.name)) = 'test';
end $$;

-- Block 4: Zoho owners Apply: an unmapped owner gets no account ----------------
create or replace function public.fr_apply_zoho_owners()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me     uuid := public.fr_current_employee_id();
  v_deals  int;
  v_pm     int;
  v_orgs   int;
begin
  if not public.fr_is_super_admin() then
    raise exception 'Only a super admin can apply Zoho owners';
  end if;
  perform set_config('fr.owner_name_as_is', 'on', true);

  -- Deals: the mapped person, or no account under the Zoho owner's name.
  with mapped as (select zoho_owner, employee_id from fr_zoho_owner_map where employee_id is not null),
  target as (
    select o.id, m.employee_id, coalesce(e.name, z.zoho_owner) as name
    from fr_opportunities o
    join fr_zoho_owners z on z.kind = 'deal' and o.external_ref = 'zoho_deal:' || z.zoho_id
    left join mapped m on m.zoho_owner = z.zoho_owner
    left join employees e on e.id = m.employee_id
    where o.deleted_at is null and z.zoho_owner is not null
  )
  update fr_opportunities o
  set owner_user_id = t.employee_id, owner_name = t.name, updated_by = v_me
  from target t
  where o.id = t.id
    and (o.owner_user_id is distinct from t.employee_id or o.owner_name is distinct from t.name);
  get diagnostics v_deals = row_count;

  -- PM owners: Zoho's PM Rep when mapped; a temporary PM who is mapped but
  -- not Zoho's PM Rep is cleared.
  with mapped as (select zoho_owner, employee_id from fr_zoho_owner_map where employee_id is not null),
  target as (
    select o.id, m.employee_id
    from fr_opportunities o
    join fr_zoho_owners z on z.kind = 'deal' and o.external_ref = 'zoho_deal:' || z.zoho_id
    left join mapped m on m.zoho_owner = z.zoho_pm
    where o.deleted_at is null
  )
  update fr_opportunities o
  set pm_owner_user_id = t.employee_id, updated_by = v_me
  from target t
  where o.id = t.id
    and (t.employee_id is not null
         or o.pm_owner_user_id in (select employee_id from mapped))
    and o.pm_owner_user_id is distinct from t.employee_id;
  get diagnostics v_pm = row_count;

  -- Companies: by Zoho ID, else by name when exactly one company has it.
  with mapped as (select zoho_owner, employee_id from fr_zoho_owner_map where employee_id is not null),
  z as (select * from fr_zoho_owners where kind = 'company' and zoho_owner is not null),
  src as (
    select org.id, z.zoho_owner
    from z join fr_organisations org on org.external_ref = 'zoho_company:' || z.zoho_id and org.deleted_at is null
    union
    select org.id, z.zoho_owner
    from z join fr_organisations org
      on lower(btrim(org.name)) = lower(btrim(z.record_name)) and org.deleted_at is null
    where not exists (select 1 from fr_organisations o2 where o2.external_ref = 'zoho_company:' || z.zoho_id)
      and (select count(*) from fr_organisations o3
           where lower(btrim(o3.name)) = lower(btrim(z.record_name)) and o3.deleted_at is null) = 1
  ),
  target as (
    select distinct on (s.id) s.id, m.employee_id, coalesce(e.name, s.zoho_owner) as name
    from src s
    left join mapped m on m.zoho_owner = s.zoho_owner
    left join employees e on e.id = m.employee_id
    order by s.id, m.employee_id nulls last
  )
  update fr_organisations org
  set relationship_owner_user_id = t.employee_id, relationship_owner_name = t.name, updated_by = v_me
  from target t
  where org.id = t.id
    and (org.relationship_owner_user_id is distinct from t.employee_id
         or org.relationship_owner_name is distinct from t.name);
  get diagnostics v_orgs = row_count;

  return jsonb_build_object('deals', v_deals, 'pm', v_pm, 'companies', v_orgs);
end;
$$;

revoke all on function public.fr_apply_zoho_owners() from public, anon;
grant execute on function public.fr_apply_zoho_owners() to authenticated;

-- Block 5: check — nothing should sit with someone it does not name -----------
select 'deals' as kind, count(*) filter (where owner_user_id is null) as no_account,
       count(*) filter (where e.name is distinct from o.owner_name and o.owner_user_id is not null) as wrong_account
from fr_opportunities o left join employees e on e.id = o.owner_user_id where o.deleted_at is null
union all
select 'grants', count(*) filter (where owner_user_id is null),
       count(*) filter (where e.name is distinct from g.owner_name and g.owner_user_id is not null)
from fr_grants g left join employees e on e.id = g.owner_user_id where g.deleted_at is null
union all
select 'companies', count(*) filter (where relationship_owner_user_id is null),
       count(*) filter (where e.name is distinct from c.relationship_owner_name and c.relationship_owner_user_id is not null)
from fr_organisations c left join employees e on e.id = c.relationship_owner_user_id where c.deleted_at is null
union all
select 'contacts', count(*) filter (where relationship_owner_user_id is null),
       count(*) filter (where e.name is distinct from c.relationship_owner_name and c.relationship_owner_user_id is not null)
from fr_contacts c left join employees e on e.id = c.relationship_owner_user_id where c.deleted_at is null;
