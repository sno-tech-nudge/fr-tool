import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/**
 * HNI donors are handled in a separate tool. Their records here sit under
 * companies named "HNI_…" (HNI_FS_India, HNI_Retail…), so the Deals page and
 * the dashboards leave them out unless someone chooses to include them.
 * Filtering by company id keeps every sum in the database, so totals stay exact.
 */
let cached: Promise<string[]> | null = null

export function hniOrgIds(): Promise<string[]> {
  if (!cached) {
    cached = (async () => {
      const { data, error } = await supabase.from('fr_organisations').select('id').ilike('name', 'HNI\\_%')
      if (error) { cached = null; throw new Error(error.message) }
      return ((data ?? []) as Array<{ id: string }>).map((o) => o.id)
    })()
  }
  return cached
}

/** The HNI company ids, or null while they load. */
export function useHniOrgIds(): string[] | null {
  const [ids, setIds] = useState<string[] | null>(null)
  useEffect(() => {
    let active = true
    hniOrgIds().then((list) => { if (active) setIds(list) }, () => { if (active) setIds([]) })
    return () => { active = false }
  }, [])
  return ids
}

export const isHniCompany = (name: string | null | undefined): boolean => /^HNI_/i.test(name ?? '')

/** Leaves HNI records out of any query that has an organisation_id column. */
export function withoutHni<Q>(q: Q, ids: string[]): Q {
  if (!ids.length) return q
  return (q as unknown as { not: (col: string, op: string, value: string) => Q })
    .not('organisation_id', 'in', `(${ids.join(',')})`)
}
