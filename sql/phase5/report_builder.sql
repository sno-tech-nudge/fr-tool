-- ============================================================================
-- Report builder (step 1): reports and their blocks
-- ============================================================================
-- A report is a name, a format (slides or document) and an ordered list of
-- blocks. A block is a text box or a graph picked from Dashboards / Reports,
-- with its own filters. In slide format, blocks with the same page number share
-- a slide. Reports are private to whoever made them; sharing is by export.
-- Idempotent; run block by block.

-- Block 1: reports ------------------------------------------------------------
create table if not exists public.fr_reports (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  name        text not null default 'Untitled report',
  format      text not null default 'slides' check (format in ('slides', 'document')),
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists fr_reports_employee_idx on public.fr_reports (employee_id, updated_at desc);

-- Block 2: blocks -------------------------------------------------------------
-- kind 'text': title + body. kind 'graph': title + spec
-- ({ source, key, filters }), drawn live each time the report opens.
create table if not exists public.fr_report_blocks (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references public.fr_reports(id) on delete cascade,
  page       int not null default 1,
  position   int not null default 0,
  kind       text not null check (kind in ('text', 'graph')),
  title      text,
  body       text,
  spec       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fr_report_blocks_report_idx on public.fr_report_blocks (report_id, page, position);

-- Block 3: each person sees and edits only their own -------------------------
alter table public.fr_reports enable row level security;
alter table public.fr_report_blocks enable row level security;

drop policy if exists fr_reports_own on public.fr_reports;
create policy fr_reports_own on public.fr_reports
  for all using (employee_id = public.fr_current_employee_id())
  with check (employee_id = public.fr_current_employee_id());

drop policy if exists fr_report_blocks_own on public.fr_report_blocks;
create policy fr_report_blocks_own on public.fr_report_blocks
  for all using (exists (select 1 from public.fr_reports r
                         where r.id = report_id and r.employee_id = public.fr_current_employee_id()))
  with check (exists (select 1 from public.fr_reports r
                      where r.id = report_id and r.employee_id = public.fr_current_employee_id()));

-- Block 4: last edited --------------------------------------------------------
drop trigger if exists trg_fr_reports_updated on public.fr_reports;
create trigger trg_fr_reports_updated before update on public.fr_reports
  for each row execute function public.fr_set_updated_at();
drop trigger if exists trg_fr_report_blocks_updated on public.fr_report_blocks;
create trigger trg_fr_report_blocks_updated before update on public.fr_report_blocks
  for each row execute function public.fr_set_updated_at();

-- Block 5: check --------------------------------------------------------------
select count(*) as reports from public.fr_reports;
