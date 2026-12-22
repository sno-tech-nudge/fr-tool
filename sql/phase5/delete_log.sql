-- Deletions are logged in the activity feed, as a note naming who did it:
--   * a contact            -> its company's activity
--   * a deal               -> its company's activity
--   * a grant              -> its deal's activity (or its company's, if it has no deal)
--   * a deal's product, collaborator, proposal or document -> the deal's activity
--   * a grant's instalment, allocation, receipt, report, report schedule or
--     document -> the grant's activity
-- Logged by the database, so every way of deleting is caught. The note has no
-- author (created_by null), so nobody can edit it afterwards. Idempotent.

create or replace function public.fr_log_deletion(p_parent_type text, p_parent_id uuid, p_what text)
returns void language plpgsql security definer set search_path = public as $$
declare v_who text;
begin
  if p_parent_id is null then return; end if;
  select e.name into v_who from public.employees e where e.id = public.fr_current_employee_id();
  insert into public.fr_activities (activity_type, parent_type, parent_id, subject, body, created_by)
  values ('note', p_parent_type, p_parent_id, 'Deleted ' || p_what,
          'Deleted by ' || coalesce(v_who, 'the system') || '.', null);
end $$;
revoke all on function public.fr_log_deletion(text, uuid, text) from public, anon, authenticated;

create or replace function public.fr_trg_log_deletion()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record; v_grant uuid; v_label text;
begin
  -- Soft deletes: deleted_at goes from empty to set. Hard deletes: the row itself.
  if tg_op = 'UPDATE' then
    if not (old.deleted_at is null and new.deleted_at is not null) then return new; end if;
    r := new;
  else
    r := old;
  end if;

  case tg_table_name
  when 'fr_contacts' then
    perform public.fr_log_deletion('organisation', r.organisation_id, 'contact: ' || coalesce(r.full_name, 'unnamed'));
  when 'fr_opportunities' then
    perform public.fr_log_deletion('organisation', r.organisation_id, 'deal: ' || coalesce(r.name, 'unnamed'));
  when 'fr_grants' then
    v_label := 'grant' || coalesce(': ' || r.agreement_number, '');
    if r.opportunity_id is not null then
      perform public.fr_log_deletion('opportunity', r.opportunity_id, v_label);
    else
      perform public.fr_log_deletion('organisation', r.organisation_id, v_label);
    end if;
  when 'fr_opportunity_programs' then
    select coalesce(p.code || ' · ' || p.name, 'a product') into v_label from public.fr_programs p where p.id = r.program_id;
    perform public.fr_log_deletion('opportunity', r.opportunity_id, 'product: ' || coalesce(v_label, 'a product'));
  when 'fr_opportunity_collaborators' then
    select e.name into v_label from public.employees e where e.id = r.user_id;
    perform public.fr_log_deletion('opportunity', r.opportunity_id, 'collaborator: ' || coalesce(v_label, 'someone'));
  when 'fr_proposals' then
    perform public.fr_log_deletion('opportunity', r.opportunity_id, 'proposal: ' || coalesce(r.title, 'untitled'));
  when 'fr_documents' then
    v_label := 'document: ' || coalesce(r.name, 'a file');
    if r.opportunity_id is not null then
      perform public.fr_log_deletion('opportunity', r.opportunity_id, v_label);
    elsif r.grant_id is not null then
      perform public.fr_log_deletion('grant', r.grant_id, v_label);
    else
      perform public.fr_log_deletion('organisation', r.organisation_id, v_label);
    end if;
  when 'fr_tranches' then
    perform public.fr_log_deletion('grant', r.grant_id,
      'instalment ' || r.sequence_no || ' (due ' || to_char(r.due_date, 'DD Mon YYYY') || ')');
  when 'fr_grant_allocations' then
    select coalesce(p.code || ' · ' || p.name, 'a product') into v_label from public.fr_programs p where p.id = r.program_id;
    perform public.fr_log_deletion('grant', r.grant_id, 'allocation: ' || coalesce(v_label, 'a product'));
  when 'fr_remittances' then
    select t.grant_id into v_grant from public.fr_tranches t where t.id = r.tranche_id;
    perform public.fr_log_deletion('grant', v_grant,
      'receipt of ' || coalesce(r.currency || ' ', '') || coalesce(r.amount::text, '') || coalesce(' on ' || to_char(r.received_date, 'DD Mon YYYY'), ''));
  when 'fr_compliance_milestones' then
    perform public.fr_log_deletion('grant', r.grant_id, 'report: ' || coalesce(r.title, 'untitled'));
  when 'fr_compliance_report_periods' then
    perform public.fr_log_deletion('grant', r.grant_id, 'report schedule: ' || coalesce(r.period_label, r.period_key, 'a period'));
  end case;

  if tg_op = 'UPDATE' then return new; end if;
  return old;
end $$;

do $$
declare t text;
begin
  -- Soft-deleted tables: log when deleted_at is set.
  foreach t in array array['fr_contacts','fr_opportunities','fr_grants','fr_proposals','fr_documents',
                           'fr_remittances','fr_compliance_milestones','fr_compliance_report_periods'] loop
    execute format('drop trigger if exists trg_fr_log_deletion on public.%I', t);
    execute format('create trigger trg_fr_log_deletion after update of deleted_at on public.%I
                    for each row execute function public.fr_trg_log_deletion()', t);
  end loop;
  -- Erased tables: log the row as it goes.
  foreach t in array array['fr_opportunity_programs','fr_opportunity_collaborators',
                           'fr_tranches','fr_grant_allocations'] loop
    execute format('drop trigger if exists trg_fr_log_deletion_del on public.%I', t);
    execute format('create trigger trg_fr_log_deletion_del after delete on public.%I
                    for each row execute function public.fr_trg_log_deletion()', t);
  end loop;
end $$;
