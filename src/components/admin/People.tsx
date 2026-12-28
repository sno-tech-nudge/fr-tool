import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import {
  Badge, Button, EmptyState, Input, Select, TableSkeleton, useToast,
} from '../ui'
import { useAccess } from '../../lib/accessContext'

type Person = {
  id: string
  name: string
  email: string
  erp_role: string
  managed_module: string | null
  is_active: boolean
}

type Membership = {
  user_id: string
  fr_sub_role: string
  focus: string | null
  is_active: boolean
  deleted_at: string | null
}

const ROLES = [
  { value: 'super_admin', label: 'Super admin' },
  { value: 'manager', label: 'Manager' },
  { value: 'member', label: 'Member' },
] as const

/** A member's job on the team. Observers can view everything and change nothing. */
const TEAM_ROLES = [
  { value: 'pm', label: 'PM' },
  { value: 'hunting', label: 'Hunting' },
  { value: 'finance', label: 'Finance' },
  { value: 'observer', label: 'Observer' },
] as const
type TeamRole = typeof TEAM_ROLES[number]['value']

/** fr_team_members keeps finance/observer as the sub-role and PM/Hunting as the focus. */
function teamRoleOf(m: Membership | undefined): TeamRole | '' {
  if (!m || !m.is_active || m.deleted_at) return ''
  if (m.fr_sub_role === 'finance' || m.fr_sub_role === 'observer') return m.fr_sub_role
  return m.focus === 'pm' || m.focus === 'hunting' ? m.focus : ''
}

function membershipFor(role: TeamRole) {
  return role === 'finance' || role === 'observer'
    ? { fr_sub_role: role, focus: null }
    : { fr_sub_role: 'member', focus: role }
}

const PERSON_COLS = 'id, name, email, erp_role, managed_module, is_active'

/**
 * Who uses the tool and how. Super admins and managers can do everything,
 * Configuration included. Members also get a team role. Only a super admin
 * adds people or changes their role (and never their own); a manager sets
 * members' team roles.
 */
export function People() {
  const toast = useToast()
  const access = useAccess()
  const meId = access.employeeId
  const superAdmin = access.erpRole === 'super_admin'
  const [people, setPeople] = useState<Person[] | null>(null)
  const [members, setMembers] = useState<Map<string, Membership>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newRole, setNewRole] = useState('member')
  const [newTeamRole, setNewTeamRole] = useState<TeamRole>('pm')
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    setPeople(null)
    setError(null)
    const [staff, team] = await Promise.all([
      supabase.from('employees').select(PERSON_COLS).order('name'),
      supabase.from('fr_team_members').select('user_id, fr_sub_role, focus, is_active, deleted_at'),
    ])
    if (staff.error) { setError(staff.error.message); setPeople([]); return }
    setPeople((staff.data ?? []) as Person[])
    setMembers(new Map(((team.data ?? []) as Membership[]).map((m) => [m.user_id, m])))
  }, [])

  useEffect(() => { void load() }, [load])

  /** A manager reaches fundraising through managed_module, so the two move together. */
  async function setRole(p: Person, role: string) {
    const patch: Partial<Person> = { erp_role: role, managed_module: role === 'manager' ? 'fundraising' : null }
    setSavingId(p.id)
    const { data, error: err } = await supabase
      .from('employees').update(patch).eq('id', p.id).select(PERSON_COLS).single()
    setSavingId(null)
    if (err) {
      toast.error(err.message.includes('permission denied') ? 'Only a super admin can change roles, and not their own.' : err.message)
      return
    }
    setPeople((prev) => (prev ?? []).map((x) => (x.id === p.id ? (data as Person) : x)))
    toast.success('Role updated.')
  }

  async function setTeamRole(userId: string, role: TeamRole): Promise<boolean> {
    setSavingId(userId)
    const { data, error: err } = await supabase
      .from('fr_team_members')
      .upsert({ user_id: userId, ...membershipFor(role), is_active: true, deleted_at: null }, { onConflict: 'user_id' })
      .select('user_id, fr_sub_role, focus, is_active, deleted_at')
      .single()
    setSavingId(null)
    if (err) { toast.error(err.message); return false }
    setMembers((prev) => new Map(prev).set(userId, data as Membership))
    return true
  }

  /** Adds someone (sql/phase5/add_person.sql checks the rest), with a team role if a member. */
  async function addPerson(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim() || !newEmail.trim()) { toast.error('Enter a name and an email.'); return }
    setAdding(true)
    const { data, error: err } = await supabase
      .rpc('fr_add_person', { p_name: newName, p_email: newEmail, p_erp_role: newRole })
      .single()
    if (err) { setAdding(false); toast.error(err.message); return }
    const added = data as Person
    if (newRole === 'member') await setTeamRole(added.id, newTeamRole)
    setAdding(false)
    setPeople((prev) => [...(prev ?? []), added].sort((a, b) => a.name.localeCompare(b.name)))
    setNewName('')
    setNewEmail('')
    setNewRole('member')
    setNewTeamRole('pm')
    toast.success(`Added ${added.name}`)
  }

  return (
    <div className="stack">
      <div>
        <h2 className="page__title">People</h2>
      </div>

      {superAdmin ? (
        <form className="card row" onSubmit={(e) => void addPerson(e)} style={{ gap: 'var(--space-3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 200px' }}>
            <Input label="Name" value={newName} onChange={(e) => setNewName(e.currentTarget.value)} disabled={adding} />
          </div>
          <div style={{ flex: '1 1 260px' }}>
            <Input label="Email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.currentTarget.value)} disabled={adding} />
          </div>
          <div style={{ flex: '0 0 150px' }}>
            <Select label="Role" value={newRole} onChange={(e) => setNewRole(e.currentTarget.value)} disabled={adding}>
              {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </div>
          {newRole === 'member' ? (
            <div style={{ flex: '0 0 150px' }}>
              <Select label="Team role" value={newTeamRole} onChange={(e) => setNewTeamRole(e.currentTarget.value as TeamRole)} disabled={adding}>
                {TEAM_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </div>
          ) : null}
          <Button type="submit" disabled={adding}>{adding ? 'Adding…' : 'Add person'}</Button>
        </form>
      ) : null}

      {error ? (
        <div className="card">
          <EmptyState
            title="Could not load people"
            body={error}
            action={<Button variant="secondary" onClick={() => void load()}>Retry</Button>}
          />
        </div>
      ) : people === null ? (
        <TableSkeleton rows={4} cols={4} />
      ) : people.length === 0 ? (
        <div className="card">
          <EmptyState title="No people yet" />
        </div>
      ) : (
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th style={{ width: '170px' }}>Role</th>
                <th style={{ width: '170px' }}>Team role</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => {
                const isMe = p.id === meId
                const teamRole = teamRoleOf(members.get(p.id))
                return (
                  <tr key={p.id}>
                    <td>
                      {p.name}
                      {isMe ? <> <Badge tone="outline">You</Badge></> : null}
                      {!p.is_active ? <> <Badge tone="outline">Inactive</Badge></> : null}
                    </td>
                    <td className="muted">{p.email}</td>
                    <td>
                      <Select
                        className="select--action"
                        value={p.erp_role}
                        aria-label={`Role for ${p.name}`}
                        disabled={!superAdmin || isMe || savingId === p.id}
                        onChange={(e) => void setRole(p, e.currentTarget.value)}
                      >
                        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </Select>
                    </td>
                    <td>
                      {p.erp_role === 'member' ? (
                        <Select
                          className="select--action"
                          value={teamRole}
                          aria-label={`Team role for ${p.name}`}
                          disabled={!access.isManager || savingId === p.id}
                          onChange={(e) => void setTeamRole(p.id, e.currentTarget.value as TeamRole)}
                        >
                          {/* Only shown until a role is picked; never a choice in itself. */}
                          {teamRole === '' ? <option value="" disabled>Choose</option> : null}
                          {TEAM_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </Select>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
