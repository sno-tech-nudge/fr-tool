-- Roles and edit rights (Configuration → People).
--
-- Roles:
--   * Super admin, Manager: everything, including Configuration.
--   * Member, with a team role: PM, Hunting, Finance or Observer.
--     PM / Hunting / Finance can work in the tool; Observer can view
--     everything and change nothing.
-- "Lead" is retired: leads become plain members (their PM/Hunting tag is kept).
--
-- Deals and grants: everyone on the team can VIEW every deal and grant. Only
-- these people can CHANGE one, or anything hanging off it:
--   * the manager and super admins (is_fr_manager())
--   * the deal owner, the PM owner and the deal's collaborators
--   * for a grant: its owner, plus everyone who can edit the deal it came from
--   * whoever created the record (so a new deal/grant can be finished being set up)
-- Owners match by employee id or by the owner name shown in the app.
-- Left open to non-observers on purpose: notes/activities, company-level
-- documents, and receipts (finance keeps fr_can_enter_payments()).
--
-- Idempotent: safe to run again. Run it whole.

-- ---------- 1. Team roles: retire Lead, add Observer ----------
alter table public.fr_team_members drop constraint if exists fr_team_members_fr_sub_role_check;
update public.fr_team_members set fr_sub_role = 'member' where fr_sub_role = 'lead';
alter table public.fr_team_members add constraint fr_team_members_fr_sub_role_check
  check (fr_sub_role in ('member', 'finance', 'observer'));

-- Stage reminders that went to "FR lead" now go to the manager ("CDO" recipient).
update public.fr_stage_escalations set
  amber_notify = coalesce((select array_agg(distinct x) from unnest(array_replace(amber_notify, 'fr_lead', 'cdo')) x), '{}'),
  red_notify   = coalesce((select array_agg(distinct x) from unnest(array_replace(red_notify,   'fr_lead', 'cdo')) x), '{}')
where 'fr_lead' = any(amber_notify) or 'fr_lead' = any(red_notify);

-- ---------- 2. Helpers ----------
create or replace function public.fr_is_observer()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.fr_team_members tm
    join public.employees e on e.id = tm.user_id
    where tm.user_id = public.fr_current_employee_id()
      and tm.fr_sub_role = 'observer' and tm.is_active and tm.deleted_at is null
      and e.erp_role = 'member'
  )
$$;

-- May change things at all (on the team, and not an observer).
create or replace function public.fr_can_write()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_fr_authorised() and not public.fr_is_observer()
$$;

-- Receipts: same rule as before, minus observers.
create or replace function public.fr_can_enter_payments()
returns boolean language sql stable security definer set search_path = public as $$
  select not public.fr_is_observer() and (
    public.is_fr_finance()
    or (
      public.is_fr_authorised()
      and not coalesce(
        (select s.value = 'true'::jsonb from public.fr_settings s where s.key = 'payments_finance_only'),
        false)
    )
  )
$$;

create or replace function public.fr_can_edit_deal(p_opp uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not public.fr_is_observer() and (public.is_fr_manager() or exists (
    select 1
    from public.fr_opportunities o
    cross join lateral (select public.fr_current_employee_id() as me) m
    left join public.employees e on e.id = m.me
    where o.id = p_opp and m.me is not null and (
      o.owner_user_id = m.me
      or o.pm_owner_user_id = m.me
      or o.created_by = m.me
      or (o.owner_name is not null and lower(trim(o.owner_name)) = lower(trim(e.name)))
      or exists (select 1 from public.fr_opportunity_collaborators c
                 where c.opportunity_id = o.id and c.user_id = m.me)
    )
  ))
$$;

create or replace function public.fr_can_edit_grant(p_grant uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not public.fr_is_observer() and (public.is_fr_manager() or exists (
    select 1
    from public.fr_grants g
    cross join lateral (select public.fr_current_employee_id() as me) m
    left join public.employees e on e.id = m.me
    where g.id = p_grant and m.me is not null and (
      g.owner_user_id = m.me
      or g.created_by = m.me
      or (g.owner_name is not null and lower(trim(g.owner_name)) = lower(trim(e.name)))
      or (g.opportunity_id is not null and public.fr_can_edit_deal(g.opportunity_id))
    )
  ))
$$;

-- Drops every non-read policy on a table, so it can be rebuilt below.
create or replace function public.fr__drop_write_policies(t text)
returns void language plpgsql as $$
declare p record;
begin
  for p in select policyname from pg_policies
           where schemaname = 'public' and tablename = t and cmd <> 'SELECT' loop
    execute format('drop policy if exists %I on public.%I', p.policyname, t);
  end loop;
end $$;

-- ---------- 3. Observers: view only, everywhere ----------
-- Every table whose write rule was just "on the team" gets "on the team and not
-- an observer". Where that rule was also the only read rule, a read rule is
-- added first so nobody loses sight of anything.
do $$
declare r record;
begin
  for r in select distinct tablename from pg_policies
           where schemaname = 'public' and tablename like 'fr\_%'
             and cmd = 'ALL' and qual = 'is_fr_authorised()' loop
    if not exists (select 1 from pg_policies where schemaname = 'public'
                   and tablename = r.tablename and cmd = 'SELECT') then
      execute format('create policy %I on public.%I for select using (public.is_fr_authorised())',
                     r.tablename || '_read', r.tablename);
    end if;
    perform public.fr__drop_write_policies(r.tablename);
    execute format('create policy %I on public.%I for insert with check (public.fr_can_write())',
                   r.tablename || '_ins', r.tablename);
    execute format('create policy %I on public.%I for update using (public.fr_can_write()) with check (public.fr_can_write())',
                   r.tablename || '_upd', r.tablename);
    execute format('create policy %I on public.%I for delete using (public.fr_can_write())',
                   r.tablename || '_del', r.tablename);
  end loop;
end $$;

-- ---------- 4. Deals ----------
select public.fr__drop_write_policies('fr_opportunities');
create policy fr_opportunities_insert on public.fr_opportunities
  for insert with check (public.fr_can_write());
-- with check stays broad so an owner can hand a deal over to someone else.
create policy fr_opportunities_update on public.fr_opportunities
  for update using (public.fr_can_edit_deal(id)) with check (public.fr_can_write());
create policy fr_opportunities_delete on public.fr_opportunities
  for delete using (public.fr_can_edit_deal(id));

do $$
declare t text;
begin
  foreach t in array array['fr_opportunity_collaborators','fr_opportunity_programs',
                           'fr_opportunity_stage_history','fr_proposals'] loop
    perform public.fr__drop_write_policies(t);
    execute format('create policy %I on public.%I for insert with check (public.fr_can_edit_deal(opportunity_id))', t || '_ins', t);
    execute format('create policy %I on public.%I for update using (public.fr_can_edit_deal(opportunity_id)) with check (public.fr_can_edit_deal(opportunity_id))', t || '_upd', t);
    execute format('create policy %I on public.%I for delete using (public.fr_can_edit_deal(opportunity_id))', t || '_del', t);
  end loop;
end $$;

-- ---------- 5. Grants ----------
select public.fr__drop_write_policies('fr_grants');
create policy fr_grants_insert on public.fr_grants
  for insert with check (public.fr_can_write());
create policy fr_grants_update on public.fr_grants
  for update using (public.fr_can_edit_grant(id)) with check (public.fr_can_write());
create policy fr_grants_delete on public.fr_grants
  for delete using (public.fr_can_edit_grant(id));

do $$
declare t text;
begin
  foreach t in array array['fr_grant_allocations','fr_tranches','fr_compliance_report_periods'] loop
    perform public.fr__drop_write_policies(t);
    execute format('create policy %I on public.%I for insert with check (public.fr_can_edit_grant(grant_id))', t || '_ins', t);
    execute format('create policy %I on public.%I for update using (public.fr_can_edit_grant(grant_id)) with check (public.fr_can_edit_grant(grant_id))', t || '_upd', t);
    execute format('create policy %I on public.%I for delete using (public.fr_can_edit_grant(grant_id))', t || '_del', t);
  end loop;
end $$;

-- A report's own owner can still mark it done.
select public.fr__drop_write_policies('fr_compliance_milestones');
create policy fr_compliance_milestones_ins on public.fr_compliance_milestones for insert
  with check (public.fr_can_edit_grant(grant_id));
create policy fr_compliance_milestones_upd on public.fr_compliance_milestones for update
  using (public.fr_can_edit_grant(grant_id) or (public.fr_can_write() and owner_user_id = public.fr_current_employee_id()))
  with check (public.fr_can_edit_grant(grant_id) or (public.fr_can_write() and owner_user_id = public.fr_current_employee_id()));
create policy fr_compliance_milestones_del on public.fr_compliance_milestones for delete
  using (public.fr_can_edit_grant(grant_id));

-- ---------- 6. Documents: locked when they sit on a deal or a grant ----------
select public.fr__drop_write_policies('fr_documents');
create policy fr_documents_ins on public.fr_documents for insert
  with check (public.fr_can_write()
    and (opportunity_id is null or public.fr_can_edit_deal(opportunity_id))
    and (grant_id is null or public.fr_can_edit_grant(grant_id)));
create policy fr_documents_upd on public.fr_documents for update
  using (public.fr_can_write()
    and (opportunity_id is null or public.fr_can_edit_deal(opportunity_id))
    and (grant_id is null or public.fr_can_edit_grant(grant_id)))
  with check (public.fr_can_write()
    and (opportunity_id is null or public.fr_can_edit_deal(opportunity_id))
    and (grant_id is null or public.fr_can_edit_grant(grant_id)));
create policy fr_documents_del on public.fr_documents for delete
  using (public.fr_can_write()
    and (opportunity_id is null or public.fr_can_edit_deal(opportunity_id))
    and (grant_id is null or public.fr_can_edit_grant(grant_id)));

-- ---------- 7. Read rules the old edit rules used to give ----------
drop policy if exists fr_opportunities_read on public.fr_opportunities;
create policy fr_opportunities_read on public.fr_opportunities
  for select using (public.is_fr_authorised() and public.fr_can_see_record(is_confidential, owner_user_id));
drop policy if exists fr_documents_read on public.fr_documents;
create policy fr_documents_read on public.fr_documents
  for select using (public.is_fr_authorised() and opportunity_id is null);

-- ---------- 8. Checks ----------
-- Nobody is a lead any more, and the 16 escalation rules moved to the manager:
select fr_sub_role, count(*) from public.fr_team_members group by 1;
select count(*) as still_fr_lead from public.fr_stage_escalations
where 'fr_lead' = any(amber_notify) or 'fr_lead' = any(red_notify);   -- expect 0
-- Every fr_ table still has a read rule (expect no rows):
select distinct tablename from pg_policies p where schemaname = 'public' and tablename like 'fr\_%'
  and not exists (select 1 from pg_policies s where s.tablename = p.tablename and s.cmd in ('SELECT', 'ALL'));
