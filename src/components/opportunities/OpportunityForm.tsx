import { useEffect, useRef, useState } from 'react'
import { PRIORITIES } from '../../lib/priority'
import { supabase } from '../../lib/supabase'
import { Button, Checkbox, Drawer, Input, Select, useToast } from '../ui'
import {
  CAPITAL_CATEGORIES, DEAL_CATEGORIES, OPPORTUNITY_TYPES,
} from '../../lib/enums'
import { latestRateToInr } from '../../lib/fx'
import { useAccess } from '../../lib/accessContext'
import { useEmployees } from '../../hooks/useEmployees'
import { usePipelineStages } from '../../hooks/usePipelineStages'
import { OrganisationPicker } from '../organisations/OrganisationPicker'
import { DealContactPicker, type NewContact } from '../contacts/DealContactPicker'
import { DictationTextarea } from '../DictationTextarea'
import { notifyMentions, useFrPeople } from '../../lib/mentions'
import { SearchSelect } from '../SearchSelect'
import { useFrTeam } from '../../hooks/useFrTeam'

export type Opportunity = {
  id: string
  name: string
  organisation_id: string
  primary_contact_id: string | null
  capital_category: string
  opportunity_type: string
  stage_id: string
  amount: number | null
  currency: string
  amount_inr: number | null
  probability_pct: number | null
  expected_close_date: string | null
  fiscal_year: string | null
  fiscal_quarter: string | null
  owner_user_id: string
  /** The owner as shown: a person in the tool or any name. */
  owner_name?: string | null
  /** Set when the deal closes won: who manages the partnership from then on. */
  pm_owner_user_id?: string | null
  geography: string | null
  next_step: string | null
  next_step_date: string | null
  loss_reason_id: string | null
  loss_note: string | null
  is_stale: boolean
  is_confidential: boolean
  last_activity_at: string | null
  won_grant_id: string | null
  source_detail: string | null
  deal_category: string | null
  notes: string | null
  /** P0, P1 or P2; blank until the owner picks one. */
  priority?: string | null
}

type Currency = { code: string; name: string }

const EMPTY = {
  name: '', organisation_id: '', primary_contact_id: '', capital_category: 'programmatic',
  opportunity_type: 'new', stage_id: '', amount: '', currency: 'INR', probability_pct: '',
  expected_close_date: '', owner_name: '', pm_owner_user_id: '', geography: '', next_step: '', next_step_date: '',
  deal_category: 'NBD', is_confidential: false, notes: '', priority: '',
}
type Draft = typeof EMPTY

function toDraft(
  o: Opportunity | null,
  defaults: { owner: string | null; stageId: string; nameOf: (id: string) => string },
): Draft {
  if (!o) return { ...EMPTY, owner_name: defaults.owner ?? '', stage_id: defaults.stageId }
  return {
    name: o.name ?? '',
    organisation_id: o.organisation_id ?? '',
    primary_contact_id: o.primary_contact_id ?? '',
    capital_category: o.capital_category ?? 'programmatic',
    opportunity_type: o.opportunity_type ?? 'new',
    stage_id: o.stage_id ?? '',
    priority: o.priority ?? '',
    amount: o.amount != null ? String(o.amount) : '',
    currency: o.currency ?? 'INR',
    probability_pct: o.probability_pct != null ? String(o.probability_pct) : '',
    expected_close_date: o.expected_close_date ?? '',
    owner_name: o.owner_name ?? defaults.nameOf(o.owner_user_id),
    pm_owner_user_id: o.pm_owner_user_id ?? '',
    geography: o.geography ?? '',
    next_step: o.next_step ?? '',
    next_step_date: o.next_step_date ?? '',
    deal_category: o.deal_category ?? 'NBD',
    is_confidential: o.is_confidential ?? false,
    notes: o.notes ?? '',
  }
}

/**
 * Add/edit an opportunity.
 *
 * `fiscal_year` / `fiscal_quarter` are NOT sent — a database trigger derives
 * them from expected_close_date. `amount_inr` is computed here from the FX
 * rate on file so the pipeline can be summed in one currency.
 */
export function OpportunityForm({
  open, opportunity, onClose, onSaved,
}: {
  open: boolean
  opportunity: Opportunity | null
  onClose: () => void
  onSaved: (opp: Opportunity, isNew: boolean) => void
}) {
  const toast = useToast()
  const access = useAccess()
  const people = useFrPeople()
  const { employees } = useEmployees()
  const { team } = useFrTeam()
  /** The fundraising team, plus whoever holds the field now if they've left it. */
  const peopleOptions = (current: string) => {
    const list = team.map((t) => ({ value: t.id, label: t.name }))
    const held = current && !team.some((t) => t.id === current) ? employees.find((e) => e.id === current) : null
    return held ? [{ value: held.id, label: held.name }, ...list] : list
  }
  const { stages } = usePipelineStages()
  /** The team member the typed owner name matches, if any. */
  const ownerMatch = (name: string) =>
    team.find((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase())?.id ?? null

  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [currencies, setCurrencies] = useState<Currency[]>([])
  const [contacts, setContacts] = useState<Array<{ id: string; full_name: string }>>([])
  const [busy, setBusy] = useState(false)
  // A company or contact typed in but not yet saved; both are created with the deal.
  const [newCompany, setNewCompany] = useState<string | null>(null)
  const [newContact, setNewContact] = useState<NewContact | null>(null)

  // Owner suggestions: the team first, then every other name already on a deal.
  const [dealOwnerNames, setDealOwnerNames] = useState<string[]>([])
  useEffect(() => {
    if (!open) return
    void supabase.from('fr_deal_owner_names').select('name').order('name')
      .then(({ data }) => setDealOwnerNames(((data ?? []) as Array<{ name: string }>).map((r) => r.name)))
  }, [open])
  const teamNames = team.map((t) => t.name)
  const ownerSuggestions = [
    ...teamNames,
    ...dealOwnerNames.filter((n) => !teamNames.some((t) => t.toLowerCase() === n.toLowerCase())),
  ]

  // Read through a ref so the staff list loading doesn't reset the form.
  const employeesRef = useRef(employees)
  employeesRef.current = employees

  useEffect(() => {
    if (!open) return
    setDraft(toDraft(opportunity, {
      owner: access.employeeName,
      stageId: stages[0]?.id ?? '',
      nameOf: (id) => employeesRef.current.find((e) => e.id === id)?.name ?? '',
    }))
    setNewCompany(null)
    setNewContact(null)
  }, [open, opportunity, access.employeeName, stages])

  useEffect(() => {
    let active = true
    ;(async () => {
      const { data } = await supabase
        .from('fr_currencies').select('code, name').eq('is_active', true).order('sort_order')
      if (active) setCurrencies((data ?? []) as Currency[])
    })()
    return () => { active = false }
  }, [])

  // Contact picker is scoped to the chosen organisation.
  useEffect(() => {
    if (!draft.organisation_id) { setContacts([]); return }
    let active = true
    ;(async () => {
      const { data } = await supabase
        .from('fr_contacts')
        .select('id, full_name')
        .eq('organisation_id', draft.organisation_id)
        .is('deleted_at', null)
        .order('full_name')
      if (active) setContacts((data ?? []) as Array<{ id: string; full_name: string }>)
    })()
    return () => { active = false }
  }, [draft.organisation_id])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }))

  // Moving stage in the form pulls that stage's default win probability.
  function setStage(stageId: string) {
    const stage = stages.find((s) => s.id === stageId)
    setDraft((d) => ({
      ...d,
      stage_id: stageId,
      probability_pct: stage ? String(stage.probability_pct) : d.probability_pct,
    }))
  }

  async function save() {
    if (!draft.name.trim()) { toast.error('Name is required.'); return }
    if (!draft.organisation_id && !newCompany) { toast.error('Pick or add a company.'); return }
    if (!draft.owner_name.trim()) { toast.error('Add an owner.'); return }
    // A typed name that isn't a team member sits with whoever adds it.
    // A team member's name puts it with them; any other name has no account.
    const ownerId = ownerMatch(draft.owner_name) ?? null
    if (!draft.stage_id) { toast.error('Pick a stage.'); return }

    setBusy(true)
    try {
      // A new company first, then its new contact, so the deal can point at both.
      let organisationId = draft.organisation_id
      if (!organisationId && newCompany) {
        const { data, error } = await supabase.from('fr_organisations').insert({
          name: newCompany.trim(),
          donor_type: 'corporate',
          relationship_status: 'prospect',
          relationship_owner_user_id: ownerId,
          relationship_owner_name: draft.owner_name.trim(),
          created_by: access.employeeId,
          updated_by: access.employeeId,
        }).select('id').single()
        if (error) throw new Error(`Could not add the company: ${error.message}`)
        organisationId = (data as { id: string }).id
        set('organisation_id', organisationId)
        setNewCompany(null)
      }
      let contactId = draft.primary_contact_id
      if (!contactId && newContact?.full_name.trim()) {
        const { data, error } = await supabase.from('fr_contacts').insert({
          organisation_id: organisationId,
          full_name: newContact.full_name.trim(),
          phone: newContact.phone.trim() || null,
          email: newContact.email.trim() || null,
          relationship_owner_user_id: ownerId,
          relationship_owner_name: draft.owner_name.trim(),
          created_by: access.employeeId,
          updated_by: access.employeeId,
        }).select('id').single()
        if (error) throw new Error(`Could not add the contact: ${error.message}`)
        contactId = (data as { id: string }).id
        set('primary_contact_id', contactId)
        setNewContact(null)
      }

      // Win % comes from the stage unless the deal already carries its own.
      const stage = stages.find((s) => s.id === draft.stage_id)
      const probability = draft.probability_pct ? Number(draft.probability_pct) : stage?.probability_pct ?? null

      const amount = draft.amount ? Number(draft.amount) : null
      let amountInr: number | null = null
      if (amount != null) {
        const rate = await latestRateToInr(draft.currency)
        if (rate == null) {
          throw new Error(`No FX rate on file for ${draft.currency}. Add one under Configuration.`)
        }
        amountInr = Math.round(amount * rate * 100) / 100
      }

      const payload = {
        name: draft.name.trim(),
        organisation_id: organisationId,
        primary_contact_id: contactId || null,
        capital_category: draft.capital_category,
        opportunity_type: draft.opportunity_type,
        stage_id: draft.stage_id,
        priority: draft.priority || null,
        amount,
        currency: draft.currency,
        amount_inr: amountInr,
        probability_pct: probability,
        expected_close_date: draft.expected_close_date || null,
        owner_name: draft.owner_name.trim(),
        pm_owner_user_id: draft.pm_owner_user_id || null,
        geography: draft.geography.trim() || null,
        next_step: draft.next_step.trim() || null,
        next_step_date: draft.next_step_date || null,
        deal_category: draft.deal_category || null,
        is_confidential: draft.is_confidential,
        notes: draft.notes.trim() || null,
        updated_by: access.employeeId,
      }

      const isNew = !opportunity
      const res = isNew
        ? await supabase.from('fr_opportunities')
            .insert({ ...payload, owner_user_id: ownerId, created_by: access.employeeId }).select().single()
        : await supabase.from('fr_opportunities')
            .update(payload).eq('id', opportunity.id).select().single()
      if (res.error) throw new Error(res.error.message)

      const saved = res.data as Opportunity

      // A new opportunity starts its audit trail at whatever stage it was
      // created in (from_stage_id null, per the append-only log's convention).
      if (isNew) {
        await supabase.from('fr_opportunity_stage_history').insert({
          opportunity_id: saved.id,
          from_stage_id: null,
          to_stage_id: saved.stage_id,
          changed_by: access.employeeId,
          note: 'Created',
        })
      }

      toast.success(isNew ? 'Deal added.' : 'Saved.')
      void notifyMentions({
        before: opportunity?.notes, after: draft.notes, people,
        parentType: 'opportunity', parentId: saved.id, selfId: access.employeeId,
      })
      onSaved(saved, isNew)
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
      title={opportunity ? 'Edit deal' : 'Add deal'}
      onClose={onClose}
      width={540}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <div className="stack">
        <Input
          label="Name"
          required
          value={draft.name}
          onChange={(e) => set('name', e.currentTarget.value)}
        />

        <OrganisationPicker
          label="Company"
          required
          value={draft.organisation_id}
          onChange={(v) => { set('organisation_id', v); set('primary_contact_id', ''); setNewContact(null) }}
          newName={newCompany}
          onNew={(name) => { setNewCompany(name); set('primary_contact_id', ''); setNewContact(null) }}
        />

        <DealContactPicker
          contacts={contacts}
          value={draft.primary_contact_id}
          onChange={(v) => set('primary_contact_id', v)}
          newContact={newContact}
          onNewContact={setNewContact}
          companyChosen={Boolean(draft.organisation_id || newCompany)}
        />

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Select label="Stage" required value={draft.stage_id} onChange={(e) => setStage(e.currentTarget.value)}>
              {stages.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </Select>
          </div>
          <div style={{ width: 120 }}>
            <Select label="Priority" value={draft.priority} onChange={(e) => setDraft((d) => ({ ...d, priority: e.currentTarget.value }))}>
              <option value="">None</option>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </div>
        </div>

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Input
              label="Amount"
              type="number"
              value={draft.amount}
              onChange={(e) => set('amount', e.currentTarget.value)}
            />
          </div>
          <div style={{ width: 130 }}>
            <Select label="Currency" value={draft.currency} onChange={(e) => set('currency', e.currentTarget.value)}>
              {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
            </Select>
          </div>
        </div>

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Select
              label="Capital category"
              value={draft.capital_category}
              onChange={(e) => set('capital_category', e.currentTarget.value)}
            >
              {CAPITAL_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </div>
          <div className="grow">
            <Select
              label="Type"
              value={draft.opportunity_type}
              onChange={(e) => set('opportunity_type', e.currentTarget.value)}
            >
              {OPPORTUNITY_TYPES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </div>
          <div style={{ width: 120 }}>
            <Select
              label="Category"
              value={draft.deal_category}
              onChange={(e) => set('deal_category', e.currentTarget.value)}
            >
              {DEAL_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </div>
        </div>

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Input
              label="Expected close"
              type="date"
              value={draft.expected_close_date}
              onChange={(e) => set('expected_close_date', e.currentTarget.value)}
            />
          </div>
          <div className="grow">
            <SearchSelect
              label="Owner"
              required
              freeText
              value={draft.owner_name}
              options={ownerSuggestions.map((n) => ({ value: n, label: n }))}
              onChange={(v) => set('owner_name', v)}
            />
          </div>
          <div className="grow">
            <SearchSelect
              label="PM owner"
              value={draft.pm_owner_user_id}
              options={[{ value: '', label: '—' }, ...peopleOptions(draft.pm_owner_user_id)]}
              onChange={(v) => set('pm_owner_user_id', v)}
            />
          </div>
        </div>

        <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
          <div className="grow">
            <Input
              label="Next step"
              value={draft.next_step}
              onChange={(e) => set('next_step', e.currentTarget.value)}
            />
          </div>
          <div style={{ width: 170 }}>
            <Input
              label="Next step date"
              type="date"
              value={draft.next_step_date}
              onChange={(e) => set('next_step_date', e.currentTarget.value)}
            />
          </div>
        </div>

        <Input label="Geography" value={draft.geography} onChange={(e) => set('geography', e.currentTarget.value)} />
        <DictationTextarea label="Notes" mentions value={draft.notes} onChange={(v) => set('notes', v)} />

        <Checkbox
          label="Confidential"
          checked={draft.is_confidential}
          onChange={(v) => set('is_confidential', v)}
        />
      </div>
    </Drawer>
  )
}
