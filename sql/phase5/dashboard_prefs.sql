-- ============================================================================
-- Dashboard Customise: what each person chose to see
-- ============================================================================
-- One row per person per dashboard: the cards they hid. Already created as
-- block 7 of pipeline_movement.sql; this file is the same table on its own.
-- Idempotent.

create table if not exists public.fr_dashboard_prefs (
  employee_id uuid not null references public.employees(id) on delete cascade,
  dashboard   text not null,
  hidden      text[] not null default '{}',
  options     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (employee_id, dashboard)
);

alter table public.fr_dashboard_prefs enable row level security;

drop policy if exists fr_dashboard_prefs_own on public.fr_dashboard_prefs;
create policy fr_dashboard_prefs_own on public.fr_dashboard_prefs
  for all using (employee_id = public.fr_current_employee_id())
  with check (employee_id = public.fr_current_employee_id());
