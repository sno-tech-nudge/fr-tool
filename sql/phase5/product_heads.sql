-- Product heads: the people who head each product (Configuration → Product heads).
-- Idempotent. Read by the FR team, edited by the FR manager.

create table if not exists public.fr_program_heads (
  id          uuid primary key default gen_random_uuid(),
  program_id  uuid not null references public.fr_programs(id) on delete cascade,
  employee_id uuid not null references public.employees(id),
  created_at  timestamptz not null default now(),
  unique (program_id, employee_id)
);

alter table public.fr_program_heads enable row level security;

drop policy if exists fr_program_heads_select on public.fr_program_heads;
create policy fr_program_heads_select on public.fr_program_heads
  for select using (public.is_fr_authorised());

drop policy if exists fr_program_heads_write on public.fr_program_heads;
create policy fr_program_heads_write on public.fr_program_heads
  for all using (public.is_fr_manager()) with check (public.is_fr_manager());

-- Check: select count(*) from public.fr_program_heads;  -- 0 to start
