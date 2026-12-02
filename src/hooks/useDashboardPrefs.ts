import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAccess } from '../lib/accessContext'

export type DashboardPrefs = { hidden: string[]; options: Record<string, string> }

/**
 * What one person chose to see on a dashboard, saved in the database so it
 * follows them from laptop to phone. Changes show at once and save behind.
 */
export function useDashboardPrefs(dashboard: string, hiddenByDefault: string[] = []) {
  const access = useAccess()
  const [prefs, setPrefs] = useState<DashboardPrefs>({ hidden: hiddenByDefault, options: {} })

  useEffect(() => {
    if (!access.employeeId) return
    let active = true
    void supabase.from('fr_dashboard_prefs').select('hidden, options')
      .eq('employee_id', access.employeeId).eq('dashboard', dashboard).maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return
        const d = data as { hidden: string[] | null; options: Record<string, string> | null }
        setPrefs({ hidden: d.hidden ?? [], options: d.options ?? {} })
      })
    return () => { active = false }
  }, [access.employeeId, dashboard])

  const save = useCallback((next: DashboardPrefs) => {
    setPrefs(next)
    if (!access.employeeId) return
    void supabase.from('fr_dashboard_prefs').upsert({
      employee_id: access.employeeId, dashboard,
      hidden: next.hidden, options: next.options, updated_at: new Date().toISOString(),
    }, { onConflict: 'employee_id,dashboard' }).select().single()
      // A query is only sent once something waits on it.
      .then(({ error }) => { if (error) console.error('dashboard prefs', error.message) })
  }, [access.employeeId, dashboard])

  return {
    prefs,
    shown: (key: string) => !prefs.hidden.includes(key),
    setHidden: (hidden: string[]) => save({ ...prefs, hidden }),
    setOption: (key: string, value: string) => save({ ...prefs, options: { ...prefs.options, [key]: value } }),
    reset: () => save({ hidden: hiddenByDefault, options: {} }),
  }
}
