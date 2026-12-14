-- ============================================================================
-- AI usage log: one row per Gemini call, with tokens and each stage's time
-- ============================================================================
-- Written by the edge functions (service role) after every call, including
-- failed ones, so cost, speed and reliability can be read with SQL instead of
-- AI Studio. fr-extract writes here first; others can follow. Idempotent —
-- safe to run again if an earlier version of this file was run.

-- Block 1: the table ---------------------------------------------------------
create table if not exists public.fr_ai_usage (
  id               uuid primary key default gen_random_uuid(),
  function_name    text not null,              -- e.g. 'fr-extract'
  kind             text,                       -- e.g. 'contract', 'contact_card'
  model            text,
  status           text not null,              -- ok | rate_limited | error | unreadable
  http_status      int,
  ms               int,                        -- whole request, start to answer
  file_bytes       int,
  prompt_tokens    int,
  output_tokens    int,
  thinking_tokens  int,
  cached_tokens    int,
  total_tokens     int,
  employee_id      uuid references public.employees(id),
  created_at       timestamptz not null default now()
);
-- Stages and settings (added after the first version).
alter table public.fr_ai_usage add column if not exists route        text;  -- inline | files_api
alter table public.fr_ai_usage add column if not exists thinking     text;  -- low | medium | high | default
alter table public.fr_ai_usage add column if not exists download_ms  int;   -- reading the file from storage
alter table public.fr_ai_usage add column if not exists upload_ms    int;   -- handing it to Gemini (files_api only)
alter table public.fr_ai_usage add column if not exists gemini_ms    int;   -- the Gemini call itself
alter table public.fr_ai_usage add column if not exists ttft_ms      int;   -- time to first token (= gemini_ms when not streamed)
alter table public.fr_ai_usage add column if not exists error        text;  -- what went wrong, if anything
alter table public.fr_ai_usage add column if not exists attempts     int;   -- tries, including retries after 429/5xx
-- status also takes 'running' (opened at the start, completed at the end) and
-- 'refused' (stopped by the per-person or per-minute limit).
create index if not exists fr_ai_usage_person_idx on public.fr_ai_usage (employee_id, created_at desc);
create index if not exists fr_ai_usage_created_idx on public.fr_ai_usage (created_at desc);
create index if not exists fr_ai_usage_fn_idx on public.fr_ai_usage (function_name, created_at desc);

-- Block 2: access — written only by edge functions; super admins can read ---
alter table public.fr_ai_usage enable row level security;
drop policy if exists fr_ai_usage_select on public.fr_ai_usage;
create policy fr_ai_usage_select on public.fr_ai_usage
  for select using (public.fr_is_super_admin());

-- Block 3: summary, last 30 days, by function, kind and thinking level --------
select function_name, kind, thinking,
       count(*)                                                as calls,
       count(*) filter (where status <> 'ok')                  as failed,
       count(*) filter (where status = 'rate_limited')         as rate_limited,
       round(avg(ms)          filter (where status = 'ok') / 1000.0, 1) as avg_total_s,
       round(avg(download_ms) filter (where status = 'ok') / 1000.0, 1) as avg_download_s,
       round(avg(gemini_ms)   filter (where status = 'ok') / 1000.0, 1) as avg_gemini_s,
       round(avg(ttft_ms)     filter (where status = 'ok') / 1000.0, 1) as avg_ttft_s,
       round(avg(thinking_tokens) filter (where status = 'ok')) as avg_thinking_tokens,
       round(avg(output_tokens)   filter (where status = 'ok')) as avg_output_tokens,
       round(avg(total_tokens)    filter (where status = 'ok')) as avg_total_tokens,
       sum(total_tokens)                                       as tokens_total
from public.fr_ai_usage
where created_at > now() - interval '30 days'
group by function_name, kind, thinking
order by calls desc;

-- Block 4: the latest calls, one by one --------------------------------------
select created_at, function_name, kind, status, http_status, attempts, route, thinking,
       round(ms / 1000.0, 1)          as total_s,
       round(download_ms / 1000.0, 1) as download_s,
       round(upload_ms / 1000.0, 1)   as upload_s,
       round(gemini_ms / 1000.0, 1)   as gemini_s,
       round(ttft_ms / 1000.0, 1)     as ttft_s,
       round(file_bytes / 1048576.0, 2) as file_mb,
       prompt_tokens, output_tokens, thinking_tokens, total_tokens, error
from public.fr_ai_usage
order by created_at desc
limit 50;
