-- ============================================================================
-- Explorer (test): CSR people lookups
-- ============================================================================
-- One row per web search the fr-explorer edge function runs. The newest row
-- for a company is its cache (30 days); rows also count each person's daily
-- searches. Rows older than 90 days are deleted by the function itself.
-- Only the edge function writes here (service role). The fundraising team can read.
-- Everything Explorer adds is removed by explorer_drop.sql.
-- Idempotent; run block by block.

-- Block 1: the table ---------------------------------------------------------
create table if not exists public.fr_explorer_lookups (
  id           uuid primary key default gen_random_uuid(),
  query_key    text not null,                 -- lower(name) | website host
  company      jsonb not null,                -- what was searched for
  result       jsonb not null,                -- { company, people }
  sources      jsonb not null default '[]',   -- pages the search opened
  searched_by  uuid references public.employees(id),
  created_at   timestamptz not null default now()
);
create index if not exists fr_explorer_lookups_key_idx on public.fr_explorer_lookups (query_key, created_at desc);
create index if not exists fr_explorer_lookups_by_idx  on public.fr_explorer_lookups (searched_by, created_at desc);

-- Block 2: access --------------------------------------------------------------
alter table public.fr_explorer_lookups enable row level security;
drop policy if exists fr_explorer_lookups_select on public.fr_explorer_lookups;
create policy fr_explorer_lookups_select on public.fr_explorer_lookups
  for select using (public.is_fr_authorised());

-- Block 3: check -----------------------------------------------------------------
select count(*) as lookups from public.fr_explorer_lookups;

-- Block 4: timings and token counts for each search ---------------------------
-- { ms_first_person, ms_gemini, ms_total, thinking, queries,
--   tokens: { prompt, search, thinking, output, cached, total } }
alter table public.fr_explorer_lookups add column if not exists stats jsonb;

-- Block 5: read the stats (run any time) ----------------------------------------
select created_at::date                                   as day,
       company ->> 'name'                                  as company,
       stats ->> 'thinking'                                as thinking_level,
       round((stats ->> 'ms_first_person')::numeric / 1000, 1) as first_person_s,
       round((stats ->> 'ms_total')::numeric / 1000, 1)        as total_s,
       stats -> 'tokens' ->> 'thinking'                    as thinking_tokens,
       stats -> 'tokens' ->> 'output'                      as output_tokens,
       stats -> 'tokens' ->> 'search'                      as search_tokens,
       stats -> 'tokens' ->> 'total'                       as total_tokens,
       stats ->> 'queries'                                 as searches_run,
       stats -> 'grounding' ->> 'metadata'                 as search_proof,
       jsonb_array_length(result -> 'people')              as people
from public.fr_explorer_lookups
where stats is not null
order by created_at desc
limit 50;
