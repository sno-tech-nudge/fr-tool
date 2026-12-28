import { supabase } from './supabase'
import { GRANT_STATUSES, labelOf } from './enums'

/**
 * Changing a grant's status (Active, Completed, On hold, Terminated) straight
 * from a page or a row menu. The database lets the grant's owners, the deal's
 * owners and collaborators, managers and super admins do it; for anyone else
 * no row changes and the error says so.
 */
export async function setGrantStatus(grantId: string, status: string, employeeId: string | null):
  Promise<{ status: string } | { error: string }> {
  const { data, error } = await supabase.from('fr_grants')
    .update({ status, updated_by: employeeId })
    .eq('id', grantId)
    .select('status')
  if (error) return { error: error.message }
  if (!data?.length) return { error: "Only this grant's owners, collaborators and managers can change its status." }
  return { status: (data[0] as { status: string }).status }
}

export const statusLabel = (status: string | null | undefined) => labelOf(GRANT_STATUSES, status)

export const STATUS_OPTIONS = GRANT_STATUSES.map((s) => ({ value: s.value, label: s.label }))
