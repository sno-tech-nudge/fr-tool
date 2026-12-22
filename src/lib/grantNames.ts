import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/**
 * A grant is called by its deal's name everywhere (company name underneath).
 * Given grant ids, returns grant id -> deal name; grants with no deal behind
 * them are simply absent, and the caller falls back to the company name.
 */
export function useGrantDealNames(grantIds: string[]): Map<string, string> {
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const key = [...new Set(grantIds)].sort().join(',')
  useEffect(() => {
    if (!key) { setNames(new Map()); return }
    let active = true
    void supabase.from('fr_grants')
      .select('id, deal:fr_opportunities!fr_grants_opportunity_id_fkey(name)')
      .in('id', key.split(','))
      .then(({ data }) => {
        if (!active) return
        const rows = (data ?? []) as unknown as Array<{ id: string; deal: { name: string } | null }>
        setNames(new Map(rows.filter((r) => r.deal?.name).map((r) => [r.id, r.deal!.name])))
      })
    return () => { active = false }
  }, [key])
  return names
}
