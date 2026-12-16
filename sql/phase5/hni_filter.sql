-- ============================================================================
-- HNI filter: the program view gets the deal's company, so "leave HNI out"
-- (companies named "HNI_…") can be applied to the program chart too.
-- ============================================================================
-- Same view as sql/phase4/views.sql, with organisation_id added at the end
-- (create or replace allows new columns only at the end). Idempotent.

-- Block 1 ---------------------------------------------------------------------
create or replace view public.v_fr_opportunity_program_facts with (security_invoker = on) as
select
  op.id                                   as opportunity_program_id,
  op.opportunity_id,
  op.program_id,
  p.code                                  as program_code,
  p.name                                  as program_name,
  op.project_id,
  pr.code                                 as project_code,
  op.indicative_amount_inr,
  f.amount_inr,
  f.weighted_inr,
  f.capital_category,
  f.deal_category,
  f.fiscal_year,
  f.owner_user_id,
  f.stage_label,
  f.is_open,
  f.is_won,
  f.is_lost,
  f.organisation_id
from public.fr_opportunity_programs op
join public.v_fr_opportunity_facts f on f.id = op.opportunity_id
join public.fr_programs p            on p.id = op.program_id
left join public.fr_projects pr      on pr.id = op.project_id;

-- Block 2: check — expect 1 ----------------------------------------------------
select count(*) from information_schema.columns
where table_name = 'v_fr_opportunity_program_facts' and column_name = 'organisation_id';
