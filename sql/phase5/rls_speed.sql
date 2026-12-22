-- Speed: the read rules called the access helpers (fr_can_see_record,
-- is_fr_authorised, ...) once per ROW, and each call looks the user up by
-- email. On receipts and instalments that made the Grants & money dashboard
-- slow enough to time out. Same rules, rewritten so each helper runs once per
-- QUERY: wrapped as (select fn()), Postgres works it out once and reuses it.
-- Who can see what does not change. Idempotent.

-- One visibility test, written out inline in each rule below:
--   manager or super admin, or on the team and (not confidential or you own it)

-- ---------- Grants ----------
drop policy if exists fr_grants_select on public.fr_grants;
create policy fr_grants_select on public.fr_grants for select using (
  deleted_at is null and (
    (select public.is_fr_manager())
    or ((select public.is_fr_authorised())
        and (not coalesce(is_confidential, false) or owner_user_id = (select public.fr_current_employee_id())))
  )
);

drop policy if exists fr_grants_select_deal_owner on public.fr_grants;
create policy fr_grants_select_deal_owner on public.fr_grants for select using (
  deleted_at is null
  and (select public.is_fr_authorised())
  and opportunity_id in (select o.id from public.fr_opportunities o
                         where o.owner_user_id = (select public.fr_current_employee_id()))
);

-- ---------- Children of a grant ----------
-- Visible when their grant is (the grant's own rule above does the test).
drop policy if exists fr_tranches_select on public.fr_tranches;
create policy fr_tranches_select on public.fr_tranches for select using (
  grant_id in (select g.id from public.fr_grants g)
);

drop policy if exists fr_remittances_select on public.fr_remittances;
create policy fr_remittances_select on public.fr_remittances for select using (
  tranche_id in (select t.id from public.fr_tranches t)
);

drop policy if exists fr_grant_allocations_select on public.fr_grant_allocations;
create policy fr_grant_allocations_select on public.fr_grant_allocations for select using (
  grant_id in (select g.id from public.fr_grants g)
);

drop policy if exists fr_milestones_select on public.fr_compliance_milestones;
create policy fr_milestones_select on public.fr_compliance_milestones for select using (
  deleted_at is null and grant_id in (select g.id from public.fr_grants g)
);

drop policy if exists fr_report_periods_select on public.fr_compliance_report_periods;
create policy fr_report_periods_select on public.fr_compliance_report_periods for select using (
  deleted_at is null and grant_id in (select g.id from public.fr_grants g)
);

-- ---------- Deals ----------
drop policy if exists fr_opportunities_read on public.fr_opportunities;
create policy fr_opportunities_read on public.fr_opportunities for select using (
  (select public.is_fr_manager())
  or ((select public.is_fr_authorised())
      and (not coalesce(is_confidential, false) or owner_user_id = (select public.fr_current_employee_id())))
);

drop policy if exists fr_opportunities_select_pm_owner on public.fr_opportunities;
create policy fr_opportunities_select_pm_owner on public.fr_opportunities for select using (
  (select public.is_fr_authorised()) and pm_owner_user_id = (select public.fr_current_employee_id())
);

drop policy if exists fr_opportunities_select_collaborator on public.fr_opportunities;
create policy fr_opportunities_select_collaborator on public.fr_opportunities for select using (
  (select public.is_fr_authorised())
  and id in (select c.opportunity_id from public.fr_opportunity_collaborators c
             where c.user_id = (select public.fr_current_employee_id()))
);

-- Deal documents: visible when their deal is.
drop policy if exists fr_documents_select on public.fr_documents;
create policy fr_documents_select on public.fr_documents for select using (
  opportunity_id in (select o.id from public.fr_opportunities o where o.deleted_at is null)
);
drop policy if exists fr_documents_read on public.fr_documents;
create policy fr_documents_read on public.fr_documents for select using (
  (select public.is_fr_authorised()) and opportunity_id is null
);

-- ---------- Company account plans and CSR budgets ----------
drop policy if exists fr_org_account_plans_select on public.fr_org_account_plans;
create policy fr_org_account_plans_select on public.fr_org_account_plans for select using (
  organisation_id in (
    select o.id from public.fr_organisations o
    where o.deleted_at is null and (
      (select public.is_fr_manager())
      or ((select public.is_fr_authorised())
          and (not coalesce(o.confidential, false) or o.relationship_owner_user_id = (select public.fr_current_employee_id())))
    )
  )
);

drop policy if exists fr_org_csr_budgets_select on public.fr_org_csr_budgets;
create policy fr_org_csr_budgets_select on public.fr_org_csr_budgets for select using (
  organisation_id in (
    select o.id from public.fr_organisations o
    where o.deleted_at is null and (
      (select public.is_fr_manager())
      or ((select public.is_fr_authorised())
          and (not coalesce(o.confidential, false) or o.relationship_owner_user_id = (select public.fr_current_employee_id())))
    )
  )
);
