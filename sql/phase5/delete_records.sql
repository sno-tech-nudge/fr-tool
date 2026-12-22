-- Delete from the edit forms: companies, contacts, deals and grants (plus the
-- reports and report schedules from soft_delete.sql). Deleting marks the row
-- deleted; from then on it is hidden everywhere, as if erased.
--   * companies and contacts: anyone on the team except observers
--   * deals and grants: whoever can edit them (owners, PM owner,
--     collaborators, the manager and super admins)
-- A company with live deals or grants, or a deal with a live grant, is not
-- deleted: those have to go first, so nothing is left pointing at nothing.
-- Idempotent. Replaces fr_soft_delete from soft_delete.sql.

create or replace function public.fr_soft_delete(p_table text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_grant uuid;
  v_me uuid := public.fr_current_employee_id();
begin
  if p_table = 'fr_compliance_milestones' then
    select grant_id into v_grant from public.fr_compliance_milestones where id = p_id and deleted_at is null;
    if v_grant is null then raise exception 'Report not found'; end if;
    if not public.fr_can_edit_grant(v_grant) then raise exception 'Only this grant''s owners can remove its reports'; end if;
    update public.fr_compliance_milestones set deleted_at = now(), updated_by = v_me where id = p_id;

  elsif p_table = 'fr_compliance_report_periods' then
    select grant_id into v_grant from public.fr_compliance_report_periods where id = p_id and deleted_at is null;
    if v_grant is null then raise exception 'Report schedule not found'; end if;
    if not public.fr_can_edit_grant(v_grant) then raise exception 'Only this grant''s owners can remove its report schedule'; end if;
    update public.fr_compliance_report_periods set deleted_at = now(), updated_by = v_me where id = p_id;

  elsif p_table = 'fr_grants' then
    if not exists (select 1 from public.fr_grants where id = p_id and deleted_at is null) then
      raise exception 'Grant not found';
    end if;
    if not public.fr_can_edit_grant(p_id) then raise exception 'Only this grant''s owners can delete it'; end if;
    update public.fr_grants set deleted_at = now(), updated_by = v_me where id = p_id;

  elsif p_table = 'fr_opportunities' then
    if not exists (select 1 from public.fr_opportunities where id = p_id and deleted_at is null) then
      raise exception 'Deal not found';
    end if;
    if not public.fr_can_edit_deal(p_id) then raise exception 'Only this deal''s owners can delete it'; end if;
    if exists (select 1 from public.fr_grants where opportunity_id = p_id and deleted_at is null) then
      raise exception 'This deal has a grant. Delete the grant first.';
    end if;
    update public.fr_opportunities set deleted_at = now(), updated_by = v_me where id = p_id;

  elsif p_table = 'fr_organisations' then
    if not exists (select 1 from public.fr_organisations where id = p_id and deleted_at is null) then
      raise exception 'Company not found';
    end if;
    if not public.fr_can_write() then raise exception 'Observers cannot delete companies'; end if;
    if exists (select 1 from public.fr_opportunities where organisation_id = p_id and deleted_at is null)
       or exists (select 1 from public.fr_grants where organisation_id = p_id and deleted_at is null) then
      raise exception 'This company still has deals or grants. Delete or move them first.';
    end if;
    update public.fr_organisations set deleted_at = now(), updated_by = v_me where id = p_id;

  elsif p_table = 'fr_contacts' then
    if not exists (select 1 from public.fr_contacts where id = p_id and deleted_at is null) then
      raise exception 'Contact not found';
    end if;
    if not public.fr_can_write() then raise exception 'Observers cannot delete contacts'; end if;
    update public.fr_contacts set deleted_at = now(), updated_by = v_me where id = p_id;

  else
    raise exception 'Cannot remove from %', p_table;
  end if;
end $$;

revoke all on function public.fr_soft_delete(text, uuid) from public, anon;
grant execute on function public.fr_soft_delete(text, uuid) to authenticated;

-- Deleted deals and companies are hidden by the database itself, like grants.
drop policy if exists fr_opportunities_read on public.fr_opportunities;
create policy fr_opportunities_read on public.fr_opportunities for select using (
  deleted_at is null and (
    (select public.is_fr_manager())
    or ((select public.is_fr_authorised())
        and (not coalesce(is_confidential, false) or owner_user_id = (select public.fr_current_employee_id())))
  )
);
drop policy if exists fr_opportunities_select_pm_owner on public.fr_opportunities;
create policy fr_opportunities_select_pm_owner on public.fr_opportunities for select using (
  deleted_at is null
  and (select public.is_fr_authorised()) and pm_owner_user_id = (select public.fr_current_employee_id())
);
drop policy if exists fr_opportunities_select_collaborator on public.fr_opportunities;
create policy fr_opportunities_select_collaborator on public.fr_opportunities for select using (
  deleted_at is null
  and (select public.is_fr_authorised())
  and id in (select c.opportunity_id from public.fr_opportunity_collaborators c
             where c.user_id = (select public.fr_current_employee_id()))
);
drop policy if exists fr_organisations_read on public.fr_organisations;
create policy fr_organisations_read on public.fr_organisations for select using (
  deleted_at is null and (select public.is_fr_authorised())
);
