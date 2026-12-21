-- Fix for edit_rights.sql: deals and company/grant documents were readable only
-- through their old edit rule, which edit_rights.sql replaced. This puts their
-- read rules back. Confidential deals stay visible only to their owner, the
-- manager and super admins (fr_can_see_record). Idempotent.

drop policy if exists fr_opportunities_read on public.fr_opportunities;
create policy fr_opportunities_read on public.fr_opportunities
  for select using (public.is_fr_authorised() and public.fr_can_see_record(is_confidential, owner_user_id));

-- Deal documents already have their own read rule; this covers company and grant ones.
drop policy if exists fr_documents_read on public.fr_documents;
create policy fr_documents_read on public.fr_documents
  for select using (public.is_fr_authorised() and opportunity_id is null);

-- Check: should be your full count of live deals (run in the app; the editor has no signed-in email).
-- select count(*) from public.fr_opportunities where deleted_at is null;
