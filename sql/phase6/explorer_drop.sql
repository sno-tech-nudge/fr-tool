-- ============================================================================
-- Explorer (test): remove it completely
-- ============================================================================
-- Run only when Explorer is being deleted. Also delete, by hand:
--   * the fr-explorer edge function (Supabase dashboard → Edge Functions)
--   * src/routes/_app.explorer.tsx and src/lib/explorer.ts
--   * the Explorer line in src/components/Sidebar.tsx (back to the
--     greyed-out placeholder: { label: 'Explorer', icon: …, phase: 6 })
--   * supabase/functions/fr-explorer/ and this sql/phase6/ folder
-- This deletes every saved lookup and cannot be undone.

drop table if exists public.fr_explorer_lookups;
