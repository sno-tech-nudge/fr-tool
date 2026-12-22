-- Nightly purge: records deleted more than 30 days ago are erased for good.
-- Erased: companies, contacts, deals, proposals, documents, reports, report
-- schedules, activities, saved reports.
-- Kept forever: deleted grants and receipts (money history, for audits).
-- A record still referenced by something kept (say a deal behind a deleted
-- grant) is skipped, not forced. Purging writes nothing to the activity log.
-- Document files are left in storage; the storage clean-up job removes files
-- no document points at. Idempotent.

-- Purging is quiet: the deletion log has already recorded each delete.
create or replace function public.fr_log_deletion(p_parent_type text, p_parent_id uuid, p_what text)
returns void language plpgsql security definer set search_path = public as $$
declare v_who text;
begin
  if p_parent_id is null or current_setting('fr.purging', true) = 'on' then return; end if;
  select e.name into v_who from public.employees e where e.id = public.fr_current_employee_id();
  insert into public.fr_activities (activity_type, parent_type, parent_id, subject, body, created_by)
  values ('note', p_parent_type, p_parent_id, 'Deleted ' || p_what,
          'Deleted by ' || coalesce(v_who, 'the system') || '.', null);
end $$;
revoke all on function public.fr_log_deletion(text, uuid, text) from public, anon, authenticated;

create or replace function public.fr_purge_deleted(p_days int default 30)
returns table (table_name text, purged int, skipped int)
language plpgsql security definer set search_path = public as $$
declare
  t text; r record; n int; s int;
begin
  perform set_config('fr.purging', 'on', true);
  -- Children before parents, so a parent's children are gone when it comes up.
  foreach t in array array['fr_documents','fr_proposals','fr_compliance_milestones',
                           'fr_compliance_report_periods','fr_activities','fr_reports',
                           'fr_contacts','fr_opportunities','fr_organisations'] loop
    n := 0; s := 0;
    for r in execute format(
      'select id from public.%I where deleted_at is not null and deleted_at < now() - make_interval(days => $1)', t)
      using p_days loop
      begin
        if t = 'fr_organisations' then
          -- A company's own account plan and CSR budgets go with it.
          delete from public.fr_org_account_plans where organisation_id = r.id;
          delete from public.fr_org_csr_budgets where organisation_id = r.id;
        end if;
        execute format('delete from public.%I where id = $1', t) using r.id;
        n := n + 1;
      exception when foreign_key_violation then
        s := s + 1;   -- still used by something that is kept
      end;
    end loop;
    table_name := t; purged := n; skipped := s;
    return next;
  end loop;
  perform set_config('fr.purging', 'off', true);
end $$;
revoke all on function public.fr_purge_deleted(int) from public, anon, authenticated;

-- Every night at 03:15 IST (21:45 UTC).
select cron.unschedule(jobid) from cron.job where jobname = 'fr-purge-deleted';
select cron.schedule('fr-purge-deleted', '45 21 * * *', $$select public.fr_purge_deleted(30)$$);

-- Check: select jobname, schedule, active from cron.job where jobname = 'fr-purge-deleted';
-- What would go tonight (dry look, nothing erased):
-- select 'fr_contacts', count(*) from fr_contacts where deleted_at < now() - interval '30 days'
-- union all select 'fr_opportunities', count(*) from fr_opportunities where deleted_at < now() - interval '30 days'
-- union all select 'fr_documents', count(*) from fr_documents where deleted_at < now() - interval '30 days';
