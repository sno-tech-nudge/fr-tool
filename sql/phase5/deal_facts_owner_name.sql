-- ============================================================================
-- Dashboards show a deal's owner name, not the account it sits with
-- ============================================================================
-- v_fr_opportunity_facts took owner_name from the employee the deal sits with,
-- so Zoho deals whose owner has no account showed whoever ran the import.
-- Now it is the deal's own owner_name (a person in the tool or a former
-- owner's name), falling back to the employee. Same columns, same order.
-- Idempotent.

create or replace view public.v_fr_opportunity_facts with (security_invoker = on) as
select
  o.id,
  o.name,
  o.organisation_id,
  org.name                                as org_name,
  org.donor_type,
  o.stage_id,
  s.key                                   as stage_key,
  s.label                                 as stage_label,
  s.sort_order                            as stage_sort_order,
  s.terminal_type,
  o.capital_category,
  o.deal_category,
  o.opportunity_type,
  o.source_detail,
  o.amount_inr,
  o.probability_pct,
  -- The IA's weighted-pipeline contract: amount x probability.
  round(coalesce(o.amount_inr, 0) * coalesce(o.probability_pct, 0) / 100.0, 2)
                                          as weighted_inr,
  o.expected_close_date,
  o.fiscal_year,
  o.fiscal_quarter,
  o.owner_user_id,
  coalesce(nullif(o.owner_name, ''), e.name) as owner_name,
  -- The deal's own geography wins; the donor's country is the fallback.
  coalesce(nullif(o.geography, ''), org.geography_country)
                                          as geography,
  (s.is_terminal = false)                 as is_open,
  (s.terminal_type = 'won')               as is_won,
  (s.terminal_type = 'lost')              as is_lost,
  o.is_stale,
  o.last_activity_at
from public.fr_opportunities o
join public.fr_pipeline_stages s  on s.id = o.stage_id
join public.fr_organisations org  on org.id = o.organisation_id
left join public.employees e      on e.id = o.owner_user_id
where o.deleted_at is null
  and org.deleted_at is null;

-- Check: Zoho owners without an account now show under their own names.
select owner_name, count(*) as deals
from public.v_fr_opportunity_facts
group by owner_name order by deals desc limit 15;
