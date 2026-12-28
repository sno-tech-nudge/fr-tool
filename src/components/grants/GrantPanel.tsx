import { useCallback, useEffect, useState } from 'react'
import { Pencil } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Button, DetailList, EmptyState, RagBadge, Select, Skeleton, useToast } from '../ui'
import { useAccess } from '../../lib/accessContext'
import { STATUS_OPTIONS, setGrantStatus, statusLabel } from '../../lib/grantStatus'
import { DeleteRecord } from '../DeleteRecord'
import { ContractSummaryCard } from './ContractSummaryCard'
import { AgreementCell } from './AgreementCell'
import { GrantForm, type Grant } from './GrantForm'
import { AllocationsTab } from './AllocationsTab'
import { TranchesTab } from './TranchesTab'
import { ComplianceTab } from './ComplianceTab'
import { useCanEdit } from '../../lib/editRights'
import { CAPITAL_CATEGORIES, GRANT_STATUSES, grantStatusTone, labelOf } from '../../lib/enums'
import { formatAmount, formatDate, formatMoney } from '../../lib/format'
import { collectionPct, computeHealth } from '../../lib/grants'
import { fiscalYear } from '../../lib/fy'
import { useEmployees } from '../../hooks/useEmployees'
import { useBankAccounts } from '../../hooks/useBankAccounts'

export type GrantSection = 'grant' | 'allocations' | 'money' | 'reports'

/** The grant sections, as tabs on a won deal's page (and the grant page for grants with no deal). */
export const GRANT_TABS: Array<{ key: GrantSection; label: string }> = [
  { key: 'grant', label: 'Grant' },
  { key: 'money', label: 'Tranches & money' },
  { key: 'reports', label: 'Reports' },
  { key: 'allocations', label: 'Allocations' },
]

type Money = { received: number; health: 'green' | 'amber' | 'red' }

/**
 * One grant section: its details and money (Grant), instalments and receipts,
 * reports, or allocations. Loads the grant itself, so any page can show it.
 * Only the grant's owners, the manager and super admins see edit controls.
 */
export function GrantPanel({ grantId, section, onDeleted }: {
  grantId: string
  section: GrantSection
  onDeleted: () => void
}) {
  const { employees } = useEmployees()
  const { accounts } = useBankAccounts()
  const canEdit = useCanEdit('grant', grantId)
  const toast = useToast()
  const access = useAccess()

  /** Status changed straight from the page; Undo puts the old one back. */
  async function changeStatus(next: string, undoing = false) {
    if (!grant) return
    const before = grant.status
    const res = await setGrantStatus(grant.id, next, access.employeeId)
    if ('error' in res) { toast.error(res.error); return }
    setGrant((g) => (g ? { ...g, status: res.status } : g))
    if (undoing) { toast.success('Status put back.'); return }
    toast.success(`Grant marked ${statusLabel(res.status)}.`, { undo: () => void changeStatus(before, true) })
  }
  const [grant, setGrant] = useState<Grant | null>(null)
  const [money, setMoney] = useState<Money | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    const { data, error: err } = await supabase
      .from('fr_grants').select('*').eq('id', grantId).is('deleted_at', null).maybeSingle()
    if (err) { setError(err.message); return }
    if (!data) { setError('This grant could not be found.'); return }
    setGrant(data as Grant)
  }, [grantId])

  /** Received (confirmed by finance) and health both come from the instalments and reports. */
  const loadMoney = useCallback(async () => {
    const [{ data: tranches }, { data: milestones }] = await Promise.all([
      supabase.from('fr_tranches')
        .select('id, due_date, status, fr_remittances(amount_inr, confirmed_by_finance)')
        .is('fr_remittances.deleted_at', null).eq('grant_id', grantId),
      supabase.from('fr_compliance_milestones').select('due_date, status').eq('grant_id', grantId).is('deleted_at', null),
    ])
    const rows = (tranches ?? []) as Array<{
      due_date: string; status: string
      fr_remittances: Array<{ amount_inr: number; confirmed_by_finance: boolean }>
    }>
    setMoney({
      received: rows.reduce((sum, t) => sum + (t.fr_remittances ?? [])
        .filter((r) => r.confirmed_by_finance).reduce((s, r) => s + Number(r.amount_inr ?? 0), 0), 0),
      health: computeHealth([
        ...rows.map((t) => ({ status: t.status, due_date: t.due_date })),
        ...((milestones ?? []) as Array<{ due_date: string; status: string }>),
      ]),
    })
  }, [grantId])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void loadMoney() }, [loadMoney])

  if (error) return <div className="card"><EmptyState title="Could not load the grant" body={error} /></div>
  if (!grant) return <Skeleton height={160} />

  const committed = Number(grant.total_value_inr ?? 0)
  const received = money?.received ?? 0
  const pct = collectionPct(received, committed)
  const ownerName = grant.owner_name || employees.find((e) => e.id === grant.owner_user_id)?.name || '—'
  const bank = accounts.find((a) => a.id === grant.bank_account_id)

  return (
    <div data-readonly={canEdit === false ? 'true' : undefined}>
      {section === 'grant' ? (
        <div className="stack">
          <div className="card stack">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--space-3)' }}>
              <div className="rechead__meta">
                <Badge tone={grantStatusTone(grant.status)}>{labelOf(GRANT_STATUSES, grant.status)}</Badge>
                <Badge tone={grant.is_fcra ? 'fcra' : 'domestic'}>{grant.is_fcra ? 'FCRA' : 'Domestic'}</Badge>
                {money ? <RagBadge value={money.health} /> : null}
                <span className="faint" style={{ fontSize: 'var(--text-sm)' }}>{ownerName}</span>
                {grant.is_confidential ? <Badge tone="outline">Confidential</Badge> : null}
              </div>
              <Button variant="secondary" iconLeft={<Pencil size={15} />} data-edit onClick={() => setEditOpen(true)}>
                Edit grant
              </Button>
            </div>
            <div className="moneybar">
              <div className="moneybar__figures tn-num">
                <strong>{formatMoney(received)}</strong>
                <span className="muted"> received of {formatMoney(committed)}</span>
                <span className="faint"> · {Math.round(pct)}%</span>
              </div>
              <div className="progress" data-tone={money?.health} role="img"
                aria-label={`${Math.round(pct)} percent of the committed value received`}>
                <span style={{ width: `${pct}%` }} />
              </div>
            </div>
            <DetailList
              items={[
                { label: 'Capital category', value: labelOf(CAPITAL_CATEGORIES, grant.capital_category) },
                {
                  label: 'Committed value',
                  value: (
                    <span className="tn-num">
                      {formatAmount(grant.total_value, grant.currency)}
                      {grant.currency !== 'INR' ? ` · ${formatMoney(grant.total_value_inr)} at ${grant.fx_rate_at_signing}` : ''}
                    </span>
                  ),
                },
                { label: 'Signed', value: <span className="tn-num">{formatDate(grant.signed_date)}</span> },
                {
                  label: 'Term',
                  value: (
                    <span className="tn-num">
                      {formatDate(grant.start_date)} – {formatDate(grant.end_date)}
                      {grant.is_multi_year ? ' · multi-year' : ''}
                    </span>
                  ),
                },
                { label: 'Signed in', value: fiscalYear(grant.signed_date) },
                { label: 'Receiving entity', value: bank ? bank.label : null },
                { label: 'Owner', value: ownerName },
                { label: 'Agreement', value: <AgreementCell grant={grant} onSaved={setGrant} /> },
                { label: 'Notes', value: grant.notes },
              ]}
            />
          </div>
          <ContractSummaryCard grant={grant} onSaved={setGrant} />
          {/* The grant's owners, the deal's owners and collaborators, managers and super admins
              can change its status or delete it. */}
          <div className="row" style={{ justifyContent: 'flex-start', alignItems: 'flex-end', gap: 'var(--space-3)' }} data-edit>
            <div style={{ width: 180 }}>
              <Select label="Status" className="select--action" value={grant.status} onChange={(e) => void changeStatus(e.currentTarget.value)}>
                {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </div>
            <DeleteRecord table="fr_grants" id={grant.id} label="Delete grant" onDeleted={onDeleted} />
          </div>
        </div>
      ) : null}

      {section === 'allocations' ? (
        <AllocationsTab grantId={grant.id} committedInr={committed} currency={grant.currency} />
      ) : null}

      {section === 'money' ? (
        <TranchesTab
          grantId={grant.id}
          grantIsFcra={grant.is_fcra}
          currency={grant.currency}
          committedInr={committed}
          fxRate={grant.fx_rate_at_signing}
          defaultBankAccountId={grant.bank_account_id}
          startDate={grant.start_date}
          endDate={grant.end_date}
          onChanged={() => void loadMoney()}
        />
      ) : null}

      {section === 'reports' ? (
        <ComplianceTab
          grantId={grant.id}
          capitalCategory={grant.capital_category}
          startDate={grant.start_date}
          endDate={grant.end_date}
          onChanged={() => void loadMoney()}
        />
      ) : null}

      <GrantForm
        open={editOpen}
        grant={grant}
        onClose={() => setEditOpen(false)}
        onSaved={(next) => { setGrant(next); void loadMoney() }}
      />
    </div>
  )
}
