import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/**
 * Whether the signed-in person may change this deal or grant: its owners
 * (deal owner, PM owner, grant owner), the deal's collaborators, the
 * fundraising manager and super admins (sql/phase5/edit_rights.sql). Everyone
 * else on the team can view it. The database enforces this; the screens use it
 * to hide controls that would only fail. Null while it loads.
 */
export function useCanEdit(kind: 'deal' | 'grant', id: string | null | undefined): boolean | null {
  const [can, setCan] = useState<boolean | null>(null)
  useEffect(() => {
    if (!id) { setCan(null); return }
    let active = true
    setCan(null)
    const fn = kind === 'deal' ? 'fr_can_edit_deal' : 'fr_can_edit_grant'
    const arg = kind === 'deal' ? { p_opp: id } : { p_grant: id }
    void supabase.rpc(fn, arg).then(({ data, error }) => {
      // Before the SQL is run the function is missing: keep today's behaviour.
      if (active) setCan(error ? true : data === true)
    })
    return () => { active = false }
  }, [kind, id])
  return can
}
