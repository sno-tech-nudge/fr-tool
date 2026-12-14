-- ============================================================================
-- Nightly clean-up of orphaned uploads (fr-storage-cleanup)
-- ============================================================================
-- A contract or card is uploaded before its grant/contact is saved; closing
-- the tab mid-way leaves the file behind. The fr-storage-cleanup function
-- deletes files in contracts/ and contact-cards/ that no record names and that
-- are over 24 hours old. pg_cron calls it every night through pg_net.
-- Before running: deploy fr-storage-cleanup and set its CLEANUP_TOKEN secret.
-- Turn OFF "Verify JWT" for fr-storage-cleanup (function settings): it checks
-- its own CLEANUP_TOKEN instead. Replace PASTE_CLEANUP_TOKEN_HERE (twice) below,
-- in the SQL editor only — never commit the real token.

-- Block 1: extensions ------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Block 2: a dry run first — lists what WOULD be deleted, deletes nothing ----
select net.http_post(
  url     := 'https://ujevzgzgyvehtodiclfo.supabase.co/functions/v1/fr-storage-cleanup',
  headers := jsonb_build_object(
    'Content-Type',    'application/json',
    'x-cleanup-token', 'PASTE_CLEANUP_TOKEN_HERE'),
  body    := '{"dry_run": true}'::jsonb
) as request_id;

-- Block 3: read the answer (run a few seconds after block 2, or the morning
-- after a nightly run) ----------------------------------------------------------
select id, status_code, content::jsonb as answer, created
from net._http_response
order by created desc
limit 3;

-- Block 4: the nightly job, 03:00 IST (21:30 UTC). Re-running replaces it. ------
select cron.unschedule('fr-storage-cleanup')
where exists (select 1 from cron.job where jobname = 'fr-storage-cleanup');

select cron.schedule(
  'fr-storage-cleanup',
  '30 21 * * *',
  $$
  select net.http_post(
    url     := 'https://ujevzgzgyvehtodiclfo.supabase.co/functions/v1/fr-storage-cleanup',
    headers := jsonb_build_object(
      'Content-Type',    'application/json',
      'x-cleanup-token', 'PASTE_CLEANUP_TOKEN_HERE'),
    body    := '{}'::jsonb
  );
  $$
);

-- Block 5: check there is one active job and the token was filled in ------------
select jobid, schedule, active,
       position('PASTE_CLEANUP' in command) > 0 as still_placeholder
from cron.job where jobname = 'fr-storage-cleanup';
