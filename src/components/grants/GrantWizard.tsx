import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Trash2 } from 'lucide-react'
import {
  Button, Checkbox, ConfirmDialog, Drawer, Input, Select, Skeleton, Textarea, useToast,
} from '../ui'
import { CAPITAL_CATEGORIES, GRANT_STATUSES } from '../../lib/enums'
import { formatDate, formatMoney, toISODate } from '../../lib/format'
import { fiscalYear } from '../../lib/fy'
import { latestRateToInr } from '../../lib/fx'
import { useAccess } from '../../lib/accessContext'
import { useEmployees } from '../../hooks/useEmployees'
import { useBankAccounts, accountsFor } from '../../hooks/useBankAccounts'
import { usePrograms } from '../../hooks/usePrograms'
import { OrganisationPicker } from '../organisations/OrganisationPicker'
import { SearchSelect } from '../SearchSelect'
import { DictationTextarea } from '../DictationTextarea'
import { notifyMentions, useFrPeople } from '../../lib/mentions'
import { ContractUpload } from './ContractUpload'
import { removeDocument, type ContractEvidence, type ContractFields } from '../../lib/documents'
import {
  addMonths, evenSchedule, expandTemplate, milestonesFromContractRows, milestonesFromRules, round2,
  type MilestoneDraft, type MilestoneTemplate, type ScheduleRow,
} from '../../lib/grantSchedule'

export type WonOpportunity = {
  id: string
  name: string
  organisation_id: string
  capital_category: string
  amount: number | null
  currency: string
  amount_inr: number | null
  owner_user_id: string
  /** Who runs the partnership after the win; becomes the grant's owner. */
  pm_owner_user_id?: string | null
  expected_close_date: string | null
}

type AllocationDraft = {
  program_id: string
  project_id: string
  fiscal_year: string
  amount: string
}

type Currency = { code: string; name: string }

const STEPS = ['Agreement', 'Allocations', 'Tranche schedule', 'Reporting schedule']

/**
 * The one way a grant is created, in four steps (agreement, allocations,
 * tranche schedule, reporting schedule):
 *  - from a deal reaching Closed won: the company and deal are fixed, the
 *    deal's programs open the allocation split, the PM owner is recorded on
 *    the deal too;
 *  - from Grants → Add grant (`opportunity` null): a grant with no deal behind
 *    it, so step 1 asks for the donor company.
 * Uploading the contract reads it straight away and fills every step.
 *
 * PostgREST has no multi-statement transaction, so the grant is written first
 * and its children after. A child failure leaves a real grant with something
 * missing, which the grant page can finish by hand.
 */
export function GrantWizard({
  open, opportunity, onClose, onCreated,
}: {
  open: boolean
  /** The won deal; null for a grant added directly from the Grants page. */
  opportunity: WonOpportunity | null
  onClose: () => void
  onCreated: (grantId: string) => void
}) {
  const toast = useToast()
  const access = useAccess()
  const people = useFrPeople()
  const { employees } = useEmployees()
  const { accounts } = useBankAccounts()
  const { programs, projects } = usePrograms()
  const fromDeal = opportunity !== null

  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loadingPrefill, setLoadingPrefill] = useState(false)

  const [organisationId, setOrganisationId] = useState('')
  const [agreementNumber, setAgreementNumber] = useState('')
  const [capitalCategory, setCapitalCategory] = useState('programmatic')
  const [totalValue, setTotalValue] = useState('')
  const [currency, setCurrency] = useState('INR')
  const [isFcra, setIsFcra] = useState(false)
  const [signedDate, setSignedDate] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  // From a deal: the PM owner, a team member. Otherwise: any owner's name.
  const [ownerId, setOwnerId] = useState('')
  const [ownerName, setOwnerName] = useState('')
  const [status, setStatus] = useState('active')
  const [bankAccountId, setBankAccountId] = useState('')
  const [socialMediaMention, setSocialMediaMention] = useState(false)
  const [confidential, setConfidential] = useState(false)
  const [notes, setNotes] = useState('')

  const [contractPath, setContractPath] = useState<string | null>(null)
  const [contractName, setContractName] = useState<string | null>(null)
  // The contract's own words behind each header value, by field.
  const [evidence, setEvidence] = useState<Record<string, ContractEvidence> | null>(null)
  // The instalments came from the contract (vs typed in by hand).
  const [scheduleFromContract, setScheduleFromContract] = useState(false)
  const [confirmChecks, setConfirmChecks] = useState(false)
  // Null until a contract is read; then an editable digest of its terms.
  const [summary, setSummary] = useState<string | null>(null)

  const [allocations, setAllocations] = useState<AllocationDraft[]>([])
  const [trancheCount, setTrancheCount] = useState('4')
  // Null means "split the value evenly"; a list means the contract said so.
  const [scheduleRows, setScheduleRows] = useState<ScheduleRow[] | null>(null)
  const [milestones, setMilestones] = useState<MilestoneDraft[]>([])
  // Suppresses the template auto-suggestion once the contract has supplied its
  // own reporting schedule, so the effect below does not silently overwrite it.
  const [milestonesFromContract, setMilestonesFromContract] = useState(false)
  const [templates, setTemplates] = useState<MilestoneTemplate[]>([])
  const [currencies, setCurrencies] = useState<Currency[]>([])
  const [ownerNames, setOwnerNames] = useState<string[]>([])

  const legalAccounts = accountsFor(accounts, isFcra)
  const valueNum = Number(totalValue) || 0

  /* ---- start fresh each time it opens ---- */

  const prefill = useCallback(async () => {
    setLoadingPrefill(true)
    setStep(0)
    setOrganisationId(opportunity?.organisation_id ?? '')
    setAgreementNumber('')
    setCapitalCategory(opportunity?.capital_category ?? 'programmatic')
    setTotalValue(opportunity?.amount != null ? String(opportunity.amount) : '')
    setCurrency(opportunity?.currency ?? 'INR')
    setIsFcra(false)
    setOwnerId(opportunity?.pm_owner_user_id ?? '')
    setOwnerName(opportunity ? '' : access.employeeName ?? '')
    setStatus('active')
    setBankAccountId('')
    setSocialMediaMention(false)
    setConfidential(false)
    setNotes('')
    setTrancheCount('4')
    setContractPath(null)
    setSummary(null)
    setScheduleRows(null)
    setScheduleFromContract(false)
    setContractName(null)
    setEvidence(null)
    setMilestonesFromContract(false)

    const today = new Date()
    setSignedDate(toISODate(today))
    setStartDate(toISODate(today))
    setEndDate(toISODate(addMonths(today, 12)))

    // The programs already attached to the deal become the opening allocation
    // split, so the wizard starts from what the team agreed rather than blank.
    let linked: Array<{ program_id: string; project_id: string | null; indicative_amount_inr: number | null }> = []
    if (opportunity) {
      const { data } = await supabase
        .from('fr_opportunity_programs')
        .select('program_id, project_id, indicative_amount_inr')
        .eq('opportunity_id', opportunity.id)
      linked = (data ?? []) as typeof linked
    }
    setAllocations(linked.map((l) => ({
      program_id: l.program_id,
      project_id: l.project_id ?? '',
      fiscal_year: fiscalYear(today) ?? '',
      amount: l.indicative_amount_inr != null ? String(l.indicative_amount_inr) : '',
    })))
    setLoadingPrefill(false)
  }, [opportunity, access.employeeName])

  useEffect(() => { if (open) void prefill() }, [open, prefill])

  useEffect(() => {
    let active = true
    ;(async () => {
      const [t, c, o] = await Promise.all([
        supabase.from('fr_milestone_templates')
          .select('id, capital_category, milestone_type_id, name, recurrence, offset_months').eq('is_active', true),
        supabase.from('fr_currencies').select('code, name').eq('is_active', true).order('sort_order'),
        supabase.from('fr_grant_owner_names').select('name'),
      ])
      if (!active) return
      setTemplates((t.data ?? []) as MilestoneTemplate[])
      setCurrencies((c.data ?? []) as Currency[])
      setOwnerNames(((o.data ?? []) as Array<{ name: string }>).map((r) => r.name))
    })()
    return () => { active = false }
  }, [])

  const applyTemplateSuggestions = useCallback(() => {
    const matching = templates.filter((t) => t.capital_category === capitalCategory)
    setMilestones(matching.flatMap((t) => expandTemplate(t, startDate, endDate)))
    setMilestonesFromContract(false)
  }, [templates, capitalCategory, startDate, endDate])

  // Rebuilds the template suggestions as the category or term changes, unless
  // the contract already supplied its own reporting schedule — that stays put
  // until the person explicitly asks for the template instead.
  useEffect(() => {
    if (milestonesFromContract || !startDate || !endDate) return
    applyTemplateSuggestions()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, capitalCategory, startDate, endDate, milestonesFromContract])

  /* ---- contract ---- */

  /** A date input silently rejects anything that is not yyyy-mm-dd. */
  const asDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)

  /**
   * Only fields the contract actually stated are overwritten — a null from the
   * model means "not in the document", not "blank it out".
   */
  function applyContract(f: ContractFields) {
    const filled: string[] = []

    if (f.agreement_number) { setAgreementNumber(f.agreement_number); filled.push('the agreement number') }
    if (f.total_value != null && f.total_value > 0) {
      setTotalValue(String(f.total_value))
      filled.push('the value')
    }
    if (f.currency && /^[A-Za-z]{3}$/.test(f.currency)) setCurrency(f.currency.toUpperCase())
    if (f.is_foreign_contribution != null) {
      setIsFcra(f.is_foreign_contribution)
      setBankAccountId('')
    }
    // Only ever turned on by an explicit yes — silence in the document is not
    // consent to a social media mention, so it never flips the box off either.
    if (f.social_media_mention === true) {
      setSocialMediaMention(true)
      filled.push('a social media mention clause')
    }

    const signed = asDate(f.signed_date)
    const from = asDate(f.start_date)
    const to = asDate(f.end_date)
    if (signed) { setSignedDate(signed); filled.push('the signed date') }
    if (from) setStartDate(from)
    if (to) setEndDate(to)
    if (from || to) filled.push('the term')

    const rows = (f.tranches ?? []).filter((t) => t.amount != null || t.due_date)
    if (rows.length > 0) {
      setScheduleRows(rows.map((t) => {
        const due = asDate(t.due_date) ?? ''
        // How the date was arrived at, next to the contract's words.
        const how = !due
          ? 'no date in the contract; it falls on the start date until one is agreed'
          : t.condition_note ? 'due date set to the last day of this window' : ''
        const quote = t.source_quote ? `“${t.source_quote.trim()}”` : ''
        return {
          due_date: due,
          amount: t.amount != null ? String(t.amount) : '',
          condition_note: t.condition_note ?? '',
          source: [quote, how].filter(Boolean).join(' — ') || undefined,
        }
      }))
      setScheduleFromContract(true)
      filled.push(`${rows.length} instalments`)
    }

    // Reports listed with dates, plus reports stated only as a rule
    // ("quarterly, within 15 days of quarter end") laid out across the term.
    const reportRows = [
      ...milestonesFromContractRows(f.reporting_milestones ?? []),
      ...milestonesFromRules(f.reporting_rules ?? [], from ?? startDate, to ?? endDate),
    ].sort((a, b) => a.due_date.localeCompare(b.due_date))
    if (reportRows.length > 0) {
      setMilestones(reportRows)
      setMilestonesFromContract(true)
      filled.push(`${reportRows.length} reporting dates`)
    }

    setSummary(f.summary?.trim() ?? '')
    setEvidence(Object.fromEntries((f.evidence ?? []).filter((e) => e.quote).map((e) => [e.field, e])))

    if (filled.length === 0) {
      toast.error('Nothing usable was found in that document. Fill the terms in by hand.')
      return
    }
    toast.success(`Read ${filled.join(', ')}. Check it against the document.`)
  }

  /**
   * While the contract is still being read: fill step 1 as each value comes
   * in. The full read then applies everything (schedules, quotes, checks).
   */
  function applyPartial(f: Partial<ContractFields>) {
    if (f.agreement_number) setAgreementNumber(f.agreement_number)
    if (f.total_value != null && f.total_value > 0) setTotalValue(String(f.total_value))
    if (f.currency && /^[A-Za-z]{3}$/.test(f.currency)) setCurrency(f.currency.toUpperCase())
    const signed = asDate(f.signed_date ?? null)
    const from = asDate(f.start_date ?? null)
    const to = asDate(f.end_date ?? null)
    if (signed) setSignedDate(signed)
    if (from) setStartDate(from)
    if (to) setEndDate(to)
  }

  /* ---- allocation helpers ---- */

  function setAllocation(i: number, patch: Partial<AllocationDraft>) {
    setAllocations((prev) => prev.map((a, idx) => (idx === i ? { ...a, ...patch } : a)))
  }

  function setScheduleRow(i: number, patch: Partial<ScheduleRow>) {
    setScheduleRows((prev) => (prev ?? []).map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
  }

  /**
   * Leaving without creating the grant leaves the uploaded contract attached to
   * nothing, so it goes with the wizard.
   */
  function abandon() {
    if (contractPath) void removeDocument(contractPath)
    setContractPath(null)
    onClose()
  }

  function autoBalance() {
    if (allocations.length === 0) return
    const each = Math.round((valueNum / allocations.length) * 100) / 100
    setAllocations((prev) => prev.map((a, i) => ({
      ...a,
      amount: String(i === prev.length - 1
        ? Math.round((valueNum - each * (prev.length - 1)) * 100) / 100
        : each),
    })))
  }

  const allocated = allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0)
  const scheduled = (scheduleRows ?? []).reduce((s, r) => s + (Number(r.amount) || 0), 0)

  /* ---- consistency checks on what was read or typed (warnings, by step) ---- */

  const checks: Array<{ step: number; text: string }> = []
  const warn = (step: number, text: string) => checks.push({ step, text })
  const outsideTerm = (d: string) => !!startDate && !!endDate && (d < startDate || d > endDate)
  if (valueNum <= 0) warn(0, 'The committed value is empty or zero.')
  if (startDate && endDate && endDate < startDate) warn(0, 'The end date is before the start date.')
  if (signedDate && endDate && signedDate > endDate) warn(0, 'It was signed after the grant ends.')
  if (allocations.length > 0 && Math.abs(allocated - valueNum) > 0.5) {
    warn(1, `The allocations add up to ${formatMoney(allocated)}, not the committed ${formatMoney(valueNum)}.`)
  }
  if (scheduleRows) {
    if (scheduleRows.length > 0 && Math.abs(scheduled - valueNum) > 0.5) {
      warn(2, `The instalments add up to ${formatMoney(scheduled)}, not the committed ${formatMoney(valueNum)}.`)
    }
    scheduleRows.forEach((r, i) => {
      if (!Number(r.amount)) warn(2, `Instalment ${i + 1} has no amount.`)
      if (!r.due_date) warn(2, `Instalment ${i + 1} has no due date; it will fall on the start date.`)
      else if (outsideTerm(r.due_date)) warn(2, `Instalment ${i + 1} is due on ${formatDate(r.due_date)}, outside the grant term.`)
    })
  }
  milestones.filter((m) => m.include).forEach((m) => {
    const name = m.title.trim() || 'A report'
    if (!m.due_date) warn(3, `${name} has no due date, so it will not be saved.`)
    else if (startDate && m.due_date < startDate) warn(3, `${name} is due before the grant starts.`)
    else if (endDate && m.due_date > toISODate(addMonths(new Date(endDate), 6))) {
      warn(3, `${name} is due more than six months after the grant ends.`)
    }
  })
  const stepChecks = checks.filter((c) => c.step === step)

  /* ---- the contract's own words, shown to the left of the wizard ---- */

  const EVIDENCE_LABELS: Array<[string, string]> = [
    ['agreement_number', 'Agreement number'], ['total_value', 'Committed value'], ['currency', 'Currency'],
    ['signed_date', 'Signed date'], ['start_date', 'Start date'], ['end_date', 'End date'],
    ['is_foreign_contribution', 'Foreign contribution (FCRA)'], ['social_media_mention', 'Public acknowledgement'],
  ]
  const sources: Array<{ label: string; text: string; page?: number | null }> = []
  if (step === 0 && evidence) {
    for (const [key, label] of EVIDENCE_LABELS) {
      const e = evidence[key]
      if (!e?.quote) continue
      // Checked in code, not left to the prompt: an FCRA quote that never
      // mentions FCRA or anything foreign means the value was a judgement.
      const inferred = key === 'is_foreign_contribution'
        && !/fcra|foreign|overseas|outside india|usd|eur|gbp|chf|sgd|\$/i.test(e.quote)
      sources.push({
        label: inferred ? `${label} — inferred, the contract doesn't mention FCRA` : label,
        text: `“${e.quote.replace(/^Inferred from the donor's address:\s*/i, '')}”`,
        page: e.page,
      })
    }
  }
  if (step === 1 && evidence?.programs?.quote) {
    sources.push({ label: 'Programs', text: `“${evidence.programs.quote}”`, page: evidence.programs.page })
  }
  if (step === 2 && scheduleRows && scheduleFromContract) {
    scheduleRows.forEach((r, i) => { if (r.source) sources.push({ label: `Instalment ${i + 1}`, text: r.source }) })
  }
  if (step === 3 && milestonesFromContract) {
    // Rows laid out from one rule share its words: shown once, with a count.
    const groups = new Map<string, { label: string; count: number }>()
    for (const m of milestones) {
      if (!m.source) continue
      const g = groups.get(m.source)
      if (g) g.count += 1
      else groups.set(m.source, { label: m.title.split(' · ')[0] || 'Report', count: 1 })
    }
    for (const [text, g] of groups) sources.push({ label: g.count > 1 ? `${g.label} (${g.count} rows)` : g.label, text })
  }
  const sidePanel = sources.length > 0 ? (
    <div className="evidence">
      <div className="tn-micro">From the contract</div>
      {sources.map((x, i) => (
        <div key={i} className="evidence__item">
          <div className="evidence__label">{x.label}{x.page ? <span className="faint tn-num"> · p. {x.page}</span> : null}</div>
          <div className="evidence__text">{x.text}</div>
        </div>
      ))}
    </div>
  ) : undefined

  /* ---- commit ---- */

  async function create(confirmed = false) {
    if (!organisationId) { toast.error('Pick the donor company.'); setStep(0); return }
    if (checks.length > 0 && !confirmed) { setConfirmChecks(true); return }
    if (!signedDate || !startDate || !endDate) { toast.error('Signed date and term are required.'); setStep(0); return }
    if (endDate < startDate) { toast.error('The end date cannot precede the start date.'); setStep(0); return }
    // From a deal the owner is a team member (recorded on the deal too);
    // otherwise any name, with an account only when it is a team member.
    const typedOwner = ownerName.trim()
    const owner = fromDeal
      ? ownerId
      : employees.find((e) => e.name.toLowerCase() === typedOwner.toLowerCase())?.id ?? null
    if (fromDeal && !ownerId) { toast.error('Pick the PM owner.'); setStep(0); return }
    if (!fromDeal && !typedOwner) { toast.error('Add an owner.'); setStep(0); return }

    setBusy(true)
    try {
      const rate = await latestRateToInr(currency)
      if (rate == null) throw new Error(`No FX rate on file for ${currency}. Add one under Configuration.`)
      const valueInr = round2(valueNum * rate)

      const { data: grant, error: grantErr } = await supabase
        .from('fr_grants')
        .insert({
          opportunity_id: opportunity?.id ?? null,
          organisation_id: organisationId,
          agreement_number: agreementNumber.trim() || null,
          capital_category: capitalCategory,
          total_value: valueNum,
          currency,
          total_value_inr: valueInr,
          fx_rate_at_signing: rate,
          is_fcra: isFcra,
          signed_date: signedDate,
          start_date: startDate,
          end_date: endDate,
          status,
          owner_user_id: owner,
          ...(fromDeal ? {} : { owner_name: typedOwner }),
          bank_account_id: bankAccountId || null,
          agreement_document_path: contractPath,
          social_media_mention: socialMediaMention,
          is_confidential: confidential,
          contract_summary: summary?.trim() || null,
          notes: notes.trim() || null,
          created_by: access.employeeId,
          updated_by: access.employeeId,
        })
        .select()
        .single()
      if (grantErr) throw new Error(grantErr.message)

      const grantId = (grant as { id: string }).id
      const problems: string[] = []

      const usable = allocations.filter((a) => a.program_id && Number(a.amount) > 0)
      if (usable.length > 0) {
        const { error } = await supabase.from('fr_grant_allocations').insert(
          usable.map((a) => ({
            grant_id: grantId,
            program_id: a.program_id,
            project_id: a.project_id || null,
            fiscal_year: a.fiscal_year || null,
            amount: Number(a.amount),
            currency,
            amount_inr: round2(Number(a.amount) * rate),
          })),
        )
        if (error) problems.push('allocations')
      }

      const fromContract = (scheduleRows ?? []).filter((r) => Number(r.amount) > 0 || r.due_date)
      const count = Number(trancheCount) || 0

      if (fromContract.length > 0) {
        const { error } = await supabase.from('fr_tranches').insert(
          fromContract.map((r, i) => {
            const amount = Number(r.amount) || 0
            return {
              grant_id: grantId,
              sequence_no: i + 1,
              // An instalment tied to an event still has to be sorted and
              // chased, so the term start stands in until a date is agreed.
              due_date: r.due_date || startDate,
              amount,
              currency,
              amount_inr_expected: round2(amount * rate),
              trigger_type: r.due_date ? 'date_based' : 'milestone_based',
              condition_note: r.condition_note.trim() || null,
              status: 'pending',
              created_by: access.employeeId,
            }
          }),
        )
        if (error) problems.push('the tranche schedule')
      } else if (count > 0) {
        const { error } = await supabase.from('fr_tranches').insert(
          evenSchedule(count, valueNum, valueInr, startDate, endDate).map((row, i) => ({
            grant_id: grantId,
            sequence_no: i + 1,
            due_date: row.due_date,
            amount: row.amount,
            currency,
            amount_inr_expected: row.amountInr,
            trigger_type: 'date_based',
            status: 'pending',
            created_by: access.employeeId,
          })),
        )
        if (error) problems.push('the tranche schedule')
      }

      const chosen = milestones.filter((m) => m.include && m.title.trim() && m.due_date)
      if (chosen.length > 0) {
        const { error } = await supabase.from('fr_compliance_milestones').insert(
          chosen.map((m) => ({
            grant_id: grantId,
            milestone_type_id: m.milestone_type_id,
            title: m.title,
            due_date: m.due_date,
            owner_user_id: owner,
            status: 'upcoming',
            created_by: access.employeeId,
          })),
        )
        if (error) problems.push('the reporting schedule')
      }

      if (opportunity) {
        const { error: linkErr } = await supabase
          .from('fr_opportunities')
          // The PM owner is recorded on the deal too; the NBD owner stays its owner.
          .update({ won_grant_id: grantId, pm_owner_user_id: ownerId, updated_by: access.employeeId })
          .eq('id', opportunity.id)
        if (linkErr) problems.push('the link back to the deal')
      }

      void notifyMentions({
        before: null, after: notes, people,
        parentType: 'grant', parentId: grantId, selfId: access.employeeId,
      })

      if (problems.length > 0) {
        toast.error(`Grant created, but ${problems.join(', ')} could not be saved. Finish it on the grant page.`)
      } else {
        toast.success('Grant created.')
      }
      onCreated(grantId)
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the grant.')
    } finally {
      setBusy(false)
    }
  }

  const isLast = step === STEPS.length - 1
  // Team members first, then other owners' names, no repeats.
  const ownerOptions = [
    ...employees.map((e) => e.name),
    ...ownerNames.filter((n) => !employees.some((e) => e.name.toLowerCase() === n.toLowerCase()))
      .sort((a, b) => a.localeCompare(b)),
  ].map((n) => ({ value: n, label: n }))

  return (
    <Drawer
      open={open}
      title={opportunity ? `Won · ${opportunity.name}` : 'Add grant'}
      onClose={abandon}
      width={640}
      side={sidePanel}
      footer={
        <>
          <Button variant="ghost" onClick={abandon} disabled={busy}>{fromDeal ? 'Finish later' : 'Cancel'}</Button>
          {step > 0 ? (
            <Button variant="secondary" onClick={() => setStep((s) => s - 1)} disabled={busy}>
              Back
            </Button>
          ) : null}
          {isLast ? (
            <Button onClick={() => void create(false)} disabled={busy}>
              {busy ? 'Creating…' : 'Create grant'}
            </Button>
          ) : (
            <Button onClick={() => setStep((s) => s + 1)} disabled={busy}>Next</Button>
          )}
        </>
      }
    >
      <ol className="wizsteps wizsteps--oneline">
        {STEPS.map((label, i) => (
          <li key={label} data-state={i === step ? 'current' : i < step ? 'done' : undefined}>
            <span className="tn-num">{i + 1}</span> {label}
          </li>
        ))}
      </ol>

      {loadingPrefill ? <Skeleton height={200} /> : (
        <div className="stack">
          {stepChecks.length > 0 ? (
            <div className="wizwarn" role="status">
              <div className="tn-micro">Check these</div>
              <ul>{stepChecks.map((c, i) => <li key={i}>{c.text}</li>)}</ul>
            </div>
          ) : null}
          {step === 0 ? (
            <>
              {fromDeal ? null : (
                <OrganisationPicker
                  label="Donor company"
                  value={organisationId}
                  onChange={setOrganisationId}
                />
              )}
              <ContractUpload
                path={contractPath}
                fileName={contractName}
                onAttached={(p, name) => { setContractPath(p); setContractName(name) }}
                onExtracted={applyContract}
                onPartial={applyPartial}
              />
              {summary !== null ? (
                <Textarea
                  label="Contract summary"
                  rows={7}
                  value={summary}
                  onChange={(e) => setSummary(e.currentTarget.value)}
                />
              ) : null}
              <Input
                label="Agreement number"
                value={agreementNumber}
                onChange={(e) => setAgreementNumber(e.currentTarget.value)}
              />
              <Select
                label="Capital category"
                value={capitalCategory}
                onChange={(e) => setCapitalCategory(e.currentTarget.value)}
              >
                {CAPITAL_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
              <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
                <div className="grow">
                  <Input
                    label="Committed value"
                    type="number"
                    value={totalValue}
                    onChange={(e) => setTotalValue(e.currentTarget.value)}
                  />
                </div>
                <Select
                  label="Currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.currentTarget.value)}
                >
                  {currencies.some((c) => c.code === currency) ? null : <option value={currency}>{currency}</option>}
                  {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                </Select>
              </div>
              <Checkbox
                label="Foreign contribution (FCRA)"
                checked={isFcra}
                onChange={(v) => { setIsFcra(v); setBankAccountId('') }}
              />
              <Select
                label="Receiving entity"
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.currentTarget.value)}
              >
                <option value="">—</option>
                {legalAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </Select>
              <Input
                label="Signed date"
                type="date"
                required
                value={signedDate}
                onChange={(e) => setSignedDate(e.currentTarget.value)}
              />
              <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
                <div className="grow">
                  <Input
                    label="Start date"
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.currentTarget.value)}
                  />
                </div>
                <div className="grow">
                  <Input
                    label="End date"
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.currentTarget.value)}
                  />
                </div>
              </div>
              <div className="row" style={{ gap: 'var(--space-4)', alignItems: 'flex-start' }}>
                <div className="grow">
                  {fromDeal ? (
                    <Select
                      label="PM owner"
                      required
                      value={ownerId}
                      onChange={(e) => setOwnerId(e.currentTarget.value)}
                    >
                      <option value="">Who manages this partnership?</option>
                      {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                    </Select>
                  ) : (
                    <SearchSelect
                      label="Owner"
                      required
                      freeText
                      value={ownerName}
                      options={ownerOptions}
                      onChange={setOwnerName}
                    />
                  )}
                </div>
                <div className="grow">
                  <Select label="Status" value={status} onChange={(e) => setStatus(e.currentTarget.value)}>
                    {GRANT_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                </div>
              </div>
              <Checkbox
                label="Donor may be publicly acknowledged (social media, press, annual report)"
                checked={socialMediaMention}
                onChange={setSocialMediaMention}
              />
              <Checkbox label="Confidential" checked={confidential} onChange={setConfidential} />
              <DictationTextarea label="Notes" rows={3} mentions value={notes} onChange={setNotes} />
            </>
          ) : null}

          {step === 1 ? (
            <>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="tn-micro">Split across programs</span>
                <div className="row" style={{ gap: 'var(--space-2)' }}>
                  <Button size="sm" variant="secondary" onClick={autoBalance}>Auto-balance</Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setAllocations((p) => [...p, {
                      program_id: '', project_id: '', fiscal_year: fiscalYear(startDate) ?? '', amount: '',
                    }])}
                  >
                    Add row
                  </Button>
                </div>
              </div>

              {allocations.length === 0 ? (
                <p className="muted">{fromDeal ? 'No programs on this deal yet.' : 'No programs yet.'}</p>
              ) : allocations.map((a, i) => (
                <div key={i} className="row" style={{ gap: 'var(--space-3)', alignItems: 'flex-end' }}>
                  <Select
                    label="Program"
                    value={a.program_id}
                    onChange={(e) => setAllocation(i, { program_id: e.currentTarget.value, project_id: '' })}
                  >
                    <option value="">—</option>
                    {programs.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
                  </Select>
                  <Select
                    label="Project"
                    value={a.project_id}
                    onChange={(e) => setAllocation(i, { project_id: e.currentTarget.value })}
                  >
                    <option value="">—</option>
                    {projects.filter((p) => p.program_id === a.program_id)
                      .map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
                  </Select>
                  <Input
                    label="Fiscal year"
                    value={a.fiscal_year}
                    onChange={(e) => setAllocation(i, { fiscal_year: e.currentTarget.value })}
                  />
                  <div className="grow">
                    <Input
                      label="Amount"
                      type="number"
                      value={a.amount}
                      onChange={(e) => setAllocation(i, { amount: e.currentTarget.value })}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setAllocations((p) => p.filter((_, idx) => idx !== i))}
                  >
                    Remove
                  </Button>
                </div>
              ))}

              <p className="tn-num muted">
                {formatMoney(allocated)} of {formatMoney(valueNum)} allocated
                {Math.abs(valueNum - allocated) > 0.5
                  ? ` · ${formatMoney(Math.abs(valueNum - allocated))} ${allocated > valueNum ? 'over' : 'left'}`
                  : ''}
              </p>
            </>
          ) : null}

          {step === 2 ? (
            scheduleRows ? (
              <>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="tn-micro">{scheduleFromContract ? 'Read from the contract' : 'Instalments'}</span>
                  <Button size="sm" variant="secondary" onClick={() => { setScheduleRows(null); setScheduleFromContract(false) }}>
                    Split evenly instead
                  </Button>
                </div>
                {scheduleRows.map((r, i) => (
                  <div key={i} className="row" style={{ gap: 'var(--space-3)', alignItems: 'flex-end' }}>
                    <Input
                      label="Due"
                      type="date"
                      value={r.due_date}
                      onChange={(e) => setScheduleRow(i, { due_date: e.currentTarget.value })}
                    />
                    <div className="grow">
                      <Input
                        label="Amount"
                        type="number"
                        value={r.amount}
                        onChange={(e) => setScheduleRow(i, { amount: e.currentTarget.value })}
                      />
                    </div>
                    <div className="grow">
                      <Input
                        label="Condition"
                        title={r.condition_note}
                        value={r.condition_note}
                        onChange={(e) => setScheduleRow(i, { condition_note: e.currentTarget.value })}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Remove instalment"
                      title="Remove"
                      onClick={() => setScheduleRows((p) => (p ?? []).filter((_, idx) => idx !== i))}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                ))}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setScheduleRows((p) => [...(p ?? []), { due_date: '', amount: '', condition_note: '' }])}
                >
                  Add instalment
                </Button>
                <p className="tn-num muted">
                  {formatMoney(scheduled)} of {formatMoney(valueNum)} scheduled
                  {Math.abs(valueNum - scheduled) > 0.5
                    ? ` · ${formatMoney(Math.abs(valueNum - scheduled))} ${scheduled > valueNum ? 'over' : 'unscheduled'}`
                    : ''}
                </p>
              </>
            ) : (
              <>
                <Input
                  label="Number of instalments"
                  type="number"
                  min={0}
                  max={24}
                  value={trancheCount}
                  onChange={(e) => setTrancheCount(e.currentTarget.value)}
                  help={`${formatMoney(valueNum)} split evenly between ${formatDate(startDate)} and ${formatDate(endDate)}.`}
                />
                {Number(trancheCount) > 0 ? (
                  <p className="muted tn-num">
                    {formatMoney(valueNum / (Number(trancheCount) || 1))} per instalment.
                  </p>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => { setScheduleRows([{ due_date: '', amount: '', condition_note: '' }]); setScheduleFromContract(false) }}
                >
                  Enter instalments by hand
                </Button>
              </>
            )
          ) : null}

          {step === 3 ? (
            <>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="tn-micro">
                  {milestonesFromContract
                    ? 'Read from the contract'
                    : `Suggested from the ${capitalCategory} template`}
                  {' '}— untick anything that does not apply.
                </span>
              </div>

              {milestones.length === 0 ? (
                <p className="muted">No reports scheduled yet.</p>
              ) : milestones.map((m, i) => (
                <div key={i} className="row" style={{ gap: 'var(--space-3)', alignItems: 'center' }}>
                  <Checkbox
                    label=""
                    checked={m.include}
                    onChange={(v) => setMilestones((prev) =>
                      prev.map((x, idx) => (idx === i ? { ...x, include: v } : x)))}
                  />
                  <div className="grow">
                    <Input
                      aria-label="Report name"
                      title={m.title}
                      value={m.title}
                      onChange={(e) => setMilestones((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, title: e.currentTarget.value } : x)))}
                    />
                  </div>
                  <div style={{ flex: '0 0 160px' }}>
                    <Input
                      aria-label="Due date"
                      type="date"
                      value={m.due_date}
                      onChange={(e) => setMilestones((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, due_date: e.currentTarget.value } : x)))}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove report"
                    title="Remove"
                    onClick={() => setMilestones((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ))}

              <Button
                size="sm"
                variant="secondary"
                onClick={() => setMilestones((prev) => [
                  ...prev, { milestone_type_id: null, title: '', due_date: '', include: true },
                ])}
              >
                Add row
              </Button>
            </>
          ) : null}
        </div>
      )}
      <ConfirmDialog
        open={confirmChecks}
        title={`Create the grant with ${checks.length} ${checks.length === 1 ? 'thing' : 'things'} to check?`}
        body={checks.slice(0, 4).map((c) => c.text).join(' ') + (checks.length > 4 ? ` And ${checks.length - 4} more.` : '')}
        confirmLabel="Create anyway"
        busy={busy}
        onConfirm={() => { setConfirmChecks(false); void create(true) }}
        onCancel={() => setConfirmChecks(false)}
      />
    </Drawer>
  )
}
