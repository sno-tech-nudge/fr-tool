-- Removing a report, a report schedule or a grant marks it deleted
-- (deleted_at) rather than erasing it. Their read rules hide deleted rows, and
-- since edit_rights.sql the database refuses an edit that hides the row it is
-- editing. This function does the marking after checking the same rights:
--   * report or report schedule: whoever can edit its grant
--   * grant: whoever can edit it (its owners, the manager and super admins)
-- Idempotent.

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

  else
    raise exception 'Cannot remove from %', p_table;
  end if;
end $$;

revoke all on function public.fr_soft_delete(text, uuid) from public, anon;
grant execute on function public.fr_soft_delete(text, uuid) to authenticated;

-- ---------- Deal priority is no longer used (the team decided against it) ----------
alter table public.fr_opportunities drop constraint if exists fr_opportunities_priority_check;
drop index if exists public.fr_opportunities_priority_idx;
alter table public.fr_opportunities drop column if exists priority;
