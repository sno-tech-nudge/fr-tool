import { useEffect, useRef, useState } from 'react'
import { DeleteRecord } from '../DeleteRecord'
import { supabase } from '../../lib/supabase'
import { Button, Checkbox, Drawer, Input, Select, useToast } from '../ui'
import { CAPITAL_CATEGORIES, GRANT_STATUSES } from '../../lib/enums'
import { latestRateToInr } from '../../lib/fx'
import { useAccess } from '../../lib/accessContext'
import { useEmployees } from '../../hooks/useEmployees'
import { useBankAccounts, accountsFor } from '../../hooks/useBankAccounts'
import { DictationTextarea } from '../DictationTextarea'
import { SearchSelect } from '../SearchSelect'
import { notifyMentions, useFrPeople } from '../../lib/mentions'

export type Grant = {
  id: string
  opportunity_id: string | null
  organisation_id: string | null
  agreement_number: string | null
  capital_category: string
  total_value: number
  currency: string
  total_value_inr: number
  fx_rate_at_signing: number
  is_fcra: boolean
  is_multi_year: boolean
  signed_date: string
  start_date: string
  end_date: string
  status: string
  health: string
  owner_user_id: string
  /** The owner shown: a person in the tool or a former owner's name. */
  owner_name?: string | null
  bank_account_id: string | null
  agreement_document_url: string | null
  agreement_document_path: string | null
  renewal_opportunity_id: string | null
  is_confidential: boolean
  social_media_mention: boolean
  contract_summary: string | null
  notes: string | null
}

type Currency = { code: string; name: string }

const EMPTY = {
  agreement_number: '', capital_category: 'programmatic', total_value: '', currency: 'INR',
  is_fcra: false, signed_date: '', start_date: '', end_date: '', status: 'active',
  owner_name: '', bank_account_id: '', agreement_document_url: '',
  is_confidential: false, social_media_mention: false, notes: '',
}
type Draft = typeof EMPTY

function toDraft(g: Grant | null, nameOf: (id: string | null) => string): Draft {
  if (!g) return EMPTY
  return {
    agreement_number: g.agreement_number ?? '',
    capital_category: g.capital_category ?? 'programmatic',
    total_value: g.total_value != null ? String(g.total_value) : '',
    currency: g.currency ?? 'INR',
    is_fcra: g.is_fcra ?? false,
    signed_date: g.signed_date ?? '',
    start_date: g.start_date ?? '',
    end_date: g.end_date ?? '',
    status: g.status ?? 'active',
    owner_name: g.owner_name || nameOf(g.owner_user_id),
    bank_account_id: g.bank_account_id ?? '',
    agreement_document_url: g.agreement_document_url ?? '',
    is_confidential: g.is_confidential ?? false,
    social_media_mention: g.social_media_mention ?? false,
    notes: g.notes ?? '',
  }
}

/**
 * Edit a grant's header. New grants are created with GrantWizard (from a won
 * deal or from Grants → Add grant), which also lays down the allocations,
 * tranche schedule and reporting schedule; afterwards those live on the grant
 * page's tabs, which can change them without disturbing receipts.
 *
 * `is_multi_year` is NOT sent — a trigger derives it from the date span. The
 * receiving-entity list is filtered to the grant's FCRA side, because the
 * remittance trigger will reject a mismatch anyway and a dropdown that offers
 * an illegal option is just a slower error.
 */
export function GrantForm({
  open, grant, onClose, onSaved, onDeleted,
}: {
  open: boolean
  grant: Grant | null
  onClose: () => void
  onSaved: (g: Grant) => void
  /** Shown with a delete button when editing; called once it is deleted. */
  onDeleted?: () => void
}) {
  const toast = useToast()
  const access = useAccess()
  const people = useFrPeople()
  const { employees } = useEmployees()
  const { accounts } = useBankAccounts()
  // Read through a ref so the staff list arriving does not reset the form.
  const employeesRef = useRef(employees)
  employeesRef.current = employees
  const [ownerNames, setOwnerNames] = useState<string[]>([])

  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [currencies, setCurrencies] = useState<Currency[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    const nameOf = (id: string | null) => employeesRef.current.find((e) => e.id === id)?.name ?? ''
    setDraft(toDraft(grant, nameOf))
    void supabase.from('fr_grant_owner_names').select('name').then(({ data }) =>
      setOwnerNames(((data ?? []) as Array<{ name: string }>).map((r) => r.name)))
  }, [open, grant, access.employeeId])

  useEffect(() => {
    let active = true
    ;(async () => {
      const { data } = await supabase
        .from('fr_currencies').select('code, name').eq('is_active', true).order('sort_order')
      if (active) setCurrencies((data ?? []) as Currency[])
    })()
    return () => { active = false }
  }, [])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }))

  const legalAccounts = accountsFor(accounts, draft.is_fcra)

  // Flipping the FCRA side invalidates an account from the other side.
  function setFcra(next: boolean) {
    setDraft((d) => ({
      ...d,
      is_fcra: next,
      bank_account_id: accounts.find((a) => a.id === d.bank_account_id)?.is_fcra === next
        ? d.bank_account_id
        : '',
    }))
  }

  async function save() {
    if (!grant) return
    if (!draft.signed_date) { toast.error('Signed date is required.'); return }
    if (!draft.start_date || !draft.end_date) { toast.error('The grant term is required.'); return }
    if (draft.end_date < draft.start_date) { toast.error('The end date cannot precede the start date.'); return }
    const ownerName = draft.owner_name.trim()
    if (!ownerName) { toast.error('Add an owner.'); return }

    setBusy(true)
    try {
      const value = draft.total_value ? Number(draft.total_value) : 0
      const rate = await latestRateToInr(draft.currency)
      if (rate == null) {
        throw new Error(`No FX rate on file for ${draft.currency}. Add one under Configuration.`)
      }

      const { data, error } = await supabase.from('fr_grants').update({
        agreement_number: draft.agreement_number.trim() || null,
        capital_category: draft.capital_category,
        total_value: value,
        currency: draft.currency,
        total_value_inr: Math.round(value * rate * 100) / 100,
        fx_rate_at_signing: rate,
        is_fcra: draft.is_fcra,
        signed_date: draft.signed_date,
        start_date: draft.start_date,
        end_date: draft.end_date,
        status: draft.status,
        // A team member's name puts the grant with them; any other name has
        // no account (the database trigger does that).
        owner_name: ownerName,
        bank_account_id: draft.bank_account_id || null,
        agreement_document_url: draft.agreement_document_url.trim() || null,
        is_confidential: draft.is_confidential,
        social_media_mention: draft.social_media_mention,
        notes: draft.notes.trim() || null,
        updated_by: access.employeeId,
      }).eq('id', grant.id).select().single()
      if (error) throw new Error(error.message)

      const saved = data as Grant
      toast.success('Saved.')
      void notifyMentions({
        before: grant.notes, after: draft.notes, people,
        parentType: 'grant', parentId: saved.id, selfId: access.employeeId,
      })
      onSaved(saved)
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Drawer
      open={open}
      title="Edit grant"
      onClose={onClose}
      width={640}
      footer={
        <>
          {grant && onDeleted ? (
            <DeleteRecord table="fr_grants" id={grant.id} disabled={busy} onDeleted={() => { onClose(); onDeleted() }} />
          ) : null}
          <span className="grow" />
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <div className="stack">
        <Input
          label="Agreement number"
          value={draft.agreement_number}
          onChange={(e) => set('agreement_number', e.currentTarget.value)}
        />

        <Select
          label="Capital category"
          value={draft.capital_category}
          onChange={(e) => set('capital_category', e.currentTarget.value)}
        >
          {CAPITAL_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Input
              label="Committed value"
              type="number"
              value={draft.total_value}
              onChange={(e) => set('total_value', e.currentTarget.value)}
            />
          </div>
          <Select
            label="Currency"
            value={draft.currency}
            onChange={(e) => set('currency', e.currentTarget.value)}
          >
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
          </Select>
        </div>

        <Checkbox
          label="Foreign contribution (FCRA)"
          checked={draft.is_fcra}
          onChange={setFcra}
        />

        <Select
          label="Receiving entity"
          value={draft.bank_account_id}
          onChange={(e) => set('bank_account_id', e.currentTarget.value)}
        >
          <option value="">—</option>
          {legalAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </Select>

        <Input
          label="Signed date"
          type="date"
          required
          value={draft.signed_date}
          onChange={(e) => set('signed_date', e.currentTarget.value)}
        />

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Input
              label="Start date"
              type="date"
              required
              value={draft.start_date}
              onChange={(e) => set('start_date', e.currentTarget.value)}
            />
          </div>
          <div className="grow">
            <Input
              label="End date"
              type="date"
              required
              value={draft.end_date}
              onChange={(e) => set('end_date', e.currentTarget.value)}
            />
          </div>
        </div>

        <Select
          label="Status"
          value={draft.status}
          onChange={(e) => set('status', e.currentTarget.value)}
        >
          {GRANT_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>

        <SearchSelect
          label="Owner"
          required
          freeText
          value={draft.owner_name}
          options={[
            ...employees.map((e) => e.name),
            ...ownerNames.filter((n) => !employees.some((e) => e.name.toLowerCase() === n.toLowerCase())).sort((a, b) => a.localeCompare(b)),
          ].map((n) => ({ value: n, label: n }))}
          onChange={(v) => set('owner_name', v)}
        />

        <Input
          label="Agreement document URL"
          value={draft.agreement_document_url}
          onChange={(e) => set('agreement_document_url', e.currentTarget.value)}
        />

        <Checkbox
          label="Confidential"
          checked={draft.is_confidential}
          onChange={(v) => set('is_confidential', v)}
        />

        <Checkbox
          label="Donor may be publicly acknowledged (social media, press, annual report)"
          checked={draft.social_media_mention}
          onChange={(v) => set('social_media_mention', v)}
        />

        <DictationTextarea label="Notes" rows={3} mentions value={draft.notes} onChange={(v) => set('notes', v)} />
      </div>
    </Drawer>
  )
}
