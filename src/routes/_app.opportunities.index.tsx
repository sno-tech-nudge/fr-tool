import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { BoardSortMenu, type BoardSort } from '../components/opportunities/BoardSortMenu'
import { BoxChecks, QuarterChecks } from '../components/QuarterChecks'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { ArrowDown, ArrowUp, ArrowRightLeft, CircleCheck, NotebookPen, Plus, Trash2, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  Badge, Button, ConfirmDialog, EmptyState, Pagination, SearchInput, Select, Skeleton, TableSkeleton, Toggle, useToast,
} from '../components/ui'
import { RowMenu, type RowMenuItem } from '../components/RowMenu'
import { NoteRow, noteParts } from '../components/NoteRow'
import { useFrTeam } from '../hooks/useFrTeam'
import { StageBadge } from '../components/StageBadge'
import { STATUS_OPTIONS, setGrantStatus, statusLabel } from '../lib/grantStatus'
import { OpportunityForm } from '../components/opportunities/OpportunityForm'
import { GrantWizard } from '../components/grants/GrantWizard'
import { KanbanBoard, dealValue, type BoardCard } from '../components/opportunities/KanbanBoard'
import { StageMoveDialog } from '../components/opportunities/StageMoveDialog'
import { moveOpportunityStage, stageMoveRequirement, type StageMoveExtras } from '../components/opportunities/stageMove'
import { CAPITAL_CATEGORIES, DEAL_CATEGORIES, labelOf } from '../lib/enums'
import { MultiSelect } from '../components/MultiSelect'
import { formatDate, formatMoney } from '../lib/format'
import { fiscalYearOptions, joinFyList, parseFyList } from '../lib/fy'
import { ExportMenu } from '../components/ExportMenu'
import { downloadWorkbook, fileSlug, isoToDate, today, type SheetSpec } from '../lib/export/workbook'
import { useAccess } from '../lib/accessContext'
import { ANY_OWNER, effectiveOwner, ownerParam, ownerSelectValue } from '../lib/ownerFilter'
import { useEmployees } from '../hooks/useEmployees'
import { usePipelineStages, type Stage } from '../hooks/usePipelineStages'
import { useUrlFilters } from '../hooks/useUrlFilters'
import { sanitizeSearch } from '../lib/query'
import { restoreFilters, useRememberFilters } from '../lib/rememberedFilters'
import { SearchSelect } from '../components/SearchSelect'
import { useIsMobile, useIsStandalone } from '../lib/pwa'
import { useHniOrgIds, withoutHni } from '../lib/hni'

export const Route = createFileRoute('/_app/opportunities/')({
  beforeLoad: (opts) => restoreFilters('deals', '/opportunities', opts),
  component: OpportunitiesPage,
})

// view: unset means the device's own default (board on a laptop, list on a phone).
const DEFAULTS = {
  view: '', page: '', q: '', owner: '', capital_category: '', deal_category: '',
  fy: '', quarter: '', open: '', hni: '', sort: '', weighted: '', unit: '',
}

const SELECT_COLS = '*, fr_organisations(id, name)'

/** Owner filter values for a name with no account behind it. */
const NAME_PREFIX = 'n:'

/** A value quoted for a PostgREST or() filter. */
const pgQuote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** Phones show the list a page at a time; laptops show it whole. */
const PHONE_PAGE_SIZE = 50
type SortKey = 'name' | 'company' | 'stage' | 'amount' | 'close' | 'owner'

/** What the Excel export reads: the same deals, with the organisation's name. */
type ExportDeal = {
  id: string
  name: string
  capital_category: string
  deal_category: string | null
  stage_id: string
  amount: number | null
  currency: string
  amount_inr: number | null
  probability_pct: number | null
  expected_close_date: string | null
  fiscal_year: string | null
  fiscal_quarter: string | null
  owner_user_id: string
  owner_name: string | null
  geography: string | null
  next_step: string | null
  next_step_date: string | null
  source_detail: string | null
  created_at: string
  updated_at: string
  fr_organisations: { name: string } | null
}

/** The subset of an opportunity the won-wizard needs to prefill itself. */
type WonSubject = {
  id: string
  name: string
  organisation_id: string
  capital_category: string
  amount: number | null
  currency: string
  amount_inr: number | null
  owner_user_id: string
  expected_close_date: string | null
}

function OpportunitiesPage() {
  useRememberFilters('deals')
  const toast = useToast()
  const navigate = useNavigate()
  const access = useAccess()
  const { employees } = useEmployees()
  const { stages, loading: stagesLoading } = usePipelineStages()
  const { filters, setFilter } = useUrlFilters(DEFAULTS)

  const [cards, setCards] = useState<BoardCard[] | null>(null)
  // Totals for every deal the filters match (summed in the database), not just the 500 loaded.
  const [totals, setTotals] = useState<{ count: number; total: number; weighted: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)

  const [pendingMove, setPendingMove] = useState<{ card: BoardCard; toStage: Stage } | null>(null)
  // List view ⋮ menu: what this person may change on each deal (asked as the menu opens),
  // the row whose note box is open, and the deal waiting on the delete confirmation.
  const [canEditDeal, setCanEditDeal] = useState<Record<string, boolean>>({})
  /** Won deals' grants, found as the menu opens: null when the deal has none. */
  const [dealGrant, setDealGrant] = useState<Record<string, { id: string; status: string; canEdit: boolean } | null>>({})
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const [deletingDeal, setDeletingDeal] = useState<BoardCard | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const { team } = useFrTeam()
  const [moving, setMoving] = useState(false)
  const [wonDeal, setWonDeal] = useState<WonSubject | null>(null)

  const phone = useIsMobile() || useIsStandalone()
  const isBoard = filters.view ? filters.view !== 'list' : !phone
  // Board order inside each stage: amount high to low unless the person picks another.
  const boardSort: BoardSort = filters.sort === 'low' || filters.sort === 'newest' ? filters.sort : 'high'
  // Crores unless the person picks Lakhs, or turns both off ('auto': each figure's own size).
  const moneyUnit: '' | 'L' | 'Cr' = filters.unit === 'L' ? 'L' : filters.unit === 'auto' ? '' : 'Cr'
  const page = Math.max(1, Number(filters.page) || 1)

  // The board defaults to open deals only (it's a working view) and the list
  // defaults to everything — but either can be overridden explicitly via the
  // Status select, which is why an unset filter resolves per-view rather than
  // a plain default value.
  const effectiveStatus = filters.open || (isBoard ? 'open' : 'all')
  const openOnly = effectiveStatus === 'open'

  // The Owner filter is a person in the tool (by id) or a name with no account.
  const ownerPick = effectiveOwner(filters.owner, access.employeeId)
  const ownerText = ownerPick.startsWith(NAME_PREFIX) ? ownerPick.slice(NAME_PREFIX.length) : ''
  const ownerId = ownerText ? '' : ownerPick
  const ownerPersonName = ownerId ? employees.find((e) => e.id === ownerId)?.name ?? '' : ''

  // Every owner name on a deal, for the filter.
  const [ownerNames, setOwnerNames] = useState<string[]>([])
  useEffect(() => {
    void supabase.from('fr_deal_owner_names').select('name').order('name')
      .then(({ data }) => setOwnerNames(((data ?? []) as Array<{ name: string }>).map((r) => r.name)))
  }, [])

  // Deals where the chosen owner is a collaborator count as theirs too.
  const [collab, setCollab] = useState<{ owner: string; ids: string[] } | null>(null)
  useEffect(() => {
    if (!ownerId) return
    let active = true
    void supabase.from('fr_opportunity_collaborators').select('opportunity_id').eq('user_id', ownerId)
      .then(({ data }) => {
        if (active) setCollab({ owner: ownerId, ids: ((data ?? []) as Array<{ opportunity_id: string }>).map((r) => r.opportunity_id) })
      })
    return () => { active = false }
  }, [ownerId])
  const collabReady = !ownerId || collab?.owner === ownerId

  // HNI companies (named "HNI_…") are left out unless the HNI filter says Show.
  const hniIds = useHniOrgIds()
  const hniReady = filters.hni === 'show' || hniIds !== null

  /**
   * The pipeline query with every filter applied. The board and the Excel
   * export both start from it, so an export is exactly what the filters show.
   */
  const filteredQuery = useCallback((cols: string) => {
    let q = supabase.from('fr_opportunities').select(cols).is('deleted_at', null)

    if (filters.q) q = q.ilike('name', `%${sanitizeSearch(filters.q)}%`)
    // "Mine" covers deals I own, deals handed to me as PM owner, and deals
    // I collaborate on.
    if (ownerText) q = q.eq('owner_name', ownerText)
    if (ownerId) {
      const ids = collab?.owner === ownerId ? collab.ids : []
      // Owner by the name shown, so the filter agrees with the Owner column.
      const owns = ownerPersonName ? `owner_name.eq.${pgQuote(ownerPersonName)}` : `owner_user_id.eq.${ownerId}`
      q = q.or([owns, `pm_owner_user_id.eq.${ownerId}`,
        ...(ids.length ? [`id.in.(${ids.join(',')})`] : [])].join(','))
    }
    if (filters.capital_category) q = q.eq('capital_category', filters.capital_category)
    // NBD / PM can be one or both (a comma list); nothing or both ticked means all.
    const dealCats = parseFyList(filters.deal_category)
    if (dealCats.length === 1) q = q.eq('deal_category', dealCats[0])
    const fys = parseFyList(filters.fy)
    if (fys.length) q = q.in('fiscal_year', fys)
    const quarters = parseFyList(filters.quarter)
    if (quarters.length) q = q.in('fiscal_quarter', quarters)

    if (filters.hni !== 'show' && hniIds) q = withoutHni(q, hniIds)

    if (openOnly) {
      const terminal = stages.filter((s) => s.is_terminal).map((s) => s.id)
      if (terminal.length) q = q.not('stage_id', 'in', `(${terminal.join(',')})`)
    }
    return q
  }, [
    filters.q, filters.owner, filters.capital_category, filters.deal_category,
    filters.fy, filters.quarter, openOnly, stages, ownerId, ownerText, ownerPersonName, collab,
    filters.hni, hniIds,
  ])

  const load = useCallback(async () => {
    setCards(null)
    setTotals(null)
    setError(null)
    // Grouped by probability, so the weighted total comes out exact: sum(amount) x probability.
    const [{ data, error: err }, sums] = await Promise.all([
      filteredQuery(SELECT_COLS).order('updated_at', { ascending: false }).limit(500),
      filteredQuery('p:probability_pct,v:amount_inr.sum(),n:id.count()'),
    ])
    if (err || sums.error) { setError((err ?? sums.error)!.message); setCards([]); return }
    const groups = (sums.data ?? []) as unknown as Array<{ p: number | null; v: number | null; n: number }>
    setTotals({
      count: groups.reduce((a, g) => a + Number(g.n), 0),
      total: groups.reduce((a, g) => a + Number(g.v ?? 0), 0),
      weighted: groups.reduce((a, g) => a + (Number(g.v ?? 0) * Number(g.p ?? 0)) / 100, 0),
    })
    setCards((data ?? []) as unknown as BoardCard[])
  }, [filteredQuery])

  useEffect(() => { if (!stagesLoading && collabReady && hniReady) void load() }, [load, stagesLoading, collabReady, hniReady])

  /* ---- export ---- */

  /** Every deal the current filters match — not just the 500 the board loads. */
  async function exportExcel() {
    const deals: ExportDeal[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error: err } = await filteredQuery('*, fr_organisations(name)')
        .order('id').range(from, from + 999)
      if (err) throw new Error(err.message)
      deals.push(...((data ?? []) as unknown as ExportDeal[]))
      if (!data || data.length < 1000) break
    }

    const stageOf = new Map(stages.map((s) => [s.id, s]))
    const ownerOf = new Map(employees.map((e) => [e.id, e.name]))
    const status = (s?: Stage) => (s?.terminal_type === 'won' ? 'Won' : s?.terminal_type === 'lost' ? 'Lost' : 'Open')
    const day = (iso: string | null) => isoToDate(iso?.slice(0, 10))

    deals.sort((a, b) =>
      (stageOf.get(a.stage_id)?.sort_order ?? 99) - (stageOf.get(b.stage_id)?.sort_order ?? 99)
      || a.name.localeCompare(b.name))

    const pipeline: SheetSpec = {
      name: 'Deals',
      columns: [
        { header: 'Deal', width: 38 },
        { header: 'Company', width: 30 },
        { header: 'Stage', width: 22 },
        { header: 'Status', width: 10 },
        { header: 'Capital category', width: 16 },
        { header: 'NBD / PM', width: 10 },
        { header: 'Amount', kind: 'inr', width: 16 },
        { header: 'Currency', width: 10 },
        { header: 'Amount (INR)', kind: 'inr', width: 18 },
        { header: 'Win %', kind: 'int', width: 8 },
        { header: 'Weighted (INR)', kind: 'inr', width: 18 },
        { header: 'Expected close', kind: 'date', width: 16 },
        { header: 'Fiscal year', width: 12 },
        { header: 'Quarter', width: 9 },
        { header: 'Owner', width: 22 },
        { header: 'Geography', width: 18 },
        { header: 'Next step', width: 30 },
        { header: 'Next step date', kind: 'date', width: 16 },
        { header: 'Source', width: 10 },
        { header: 'Created', kind: 'date', width: 14 },
        { header: 'Last updated', kind: 'date', width: 14 },
      ],
      rows: deals.map((d) => {
        const stage = stageOf.get(d.stage_id)
        const pct = d.probability_pct ?? stage?.probability_pct ?? null
        return [
          d.name, d.fr_organisations?.name ?? null, stage?.label ?? null, status(stage),
          labelOf(CAPITAL_CATEGORIES, d.capital_category), d.deal_category,
          d.amount, d.currency, d.amount_inr, pct,
          d.amount_inr != null && pct != null ? Math.round((d.amount_inr * pct) / 100) : null,
          isoToDate(d.expected_close_date), d.fiscal_year, d.fiscal_quarter,
          d.owner_name || (ownerOf.get(d.owner_user_id) ?? null), d.geography, d.next_step, isoToDate(d.next_step_date),
          d.source_detail === 'zoho' ? 'Zoho' : d.source_detail === 'sheet' ? 'Sheet' : 'Manual',
          day(d.created_at), day(d.updated_at),
        ]
      }),
    }

    const fyText = parseFyList(filters.fy).join(', ')
    const quarterText = parseFyList(filters.quarter).join(', ')
    const applied: SheetSpec = {
      name: 'Filters',
      columns: [{ header: 'Filter', width: 22 }, { header: 'Applied', width: 40 }],
      rows: [
        ['Search', filters.q || 'None'],
        ['Owner', ownerText || (ownerId ? ownerOf.get(ownerId) ?? '—' : 'Anyone')],
        ['Capital category', filters.capital_category ? labelOf(CAPITAL_CATEGORIES, filters.capital_category) : 'All'],
        ['NBD / PM', parseFyList(filters.deal_category).length === 1 ? parseFyList(filters.deal_category)[0] : 'All'],
        ['HNI', filters.hni === 'show' ? 'Included' : 'Left out'],
        ['Financial year', fyText || 'All years'],
        ['Quarter', quarterText || 'All quarters'],
        ['Status', openOnly ? 'Open only' : 'Including closed'],
        ['Deals exported', { value: deals.length, kind: 'int' }],
        ['Exported by', access.employeeName ?? ''],
        ['Exported on', new Date().toLocaleString('en-GB')],
      ],
    }

    await downloadWorkbook(
      `${fileSlug('Deals', fyText || 'All-years', quarterText.replace(/, /g, '-'), today())}.xlsx`,
      [pipeline, applied],
    )
    toast.success(`${deals.length} ${deals.length === 1 ? 'deal' : 'deals'} exported.`)
  }

  /* ---- stage move ---- */

  async function requestMove(card: BoardCard, toStage: Stage) {
    // Only the deal's owners, collaborators, the manager and super admins may move it.
    const { data: can, error: canErr } = await supabase.rpc('fr_can_edit_deal', { p_opp: card.id })
    if (!canErr && can === false) {
      toast.error('Only this deal\'s owners and collaborators can move it.')
      return
    }
    // Anything with a precondition opens the dialog; the rest moves straight away.
    if (stageMoveRequirement(toStage) !== null) {
      setPendingMove({ card, toStage })
      return
    }
    void commitMove(card, toStage, {})
  }

  async function commitMove(card: BoardCard, toStage: Stage, extras: StageMoveExtras) {
    setMoving(true)
    // Optimistic: the card jumps columns immediately, and is put back if the
    // write fails.
    const previous = card.stage_id
    setCards((prev) => (prev ?? []).map((c) => (c.id === card.id ? { ...c, stage_id: toStage.id } : c)))

    const res = await moveOpportunityStage({
      opportunity: card, toStage, employeeId: access.employeeId, extras,
    })
    setMoving(false)
    setPendingMove(null)

    if (res.error) {
      setCards((prev) => (prev ?? []).map((c) => (c.id === card.id ? { ...c, stage_id: previous } : c)))
      toast.error(res.error)
      return
    }

    setCards((prev) => (prev ?? []).map((c) => (
      c.id === card.id ? { ...(res.opportunity as BoardCard), fr_organisations: c.fr_organisations } : c
    )))

    if (!res.historyWritten) {
      toast.error('Moved, but the stage history entry could not be written.')
    } else if (toStage.terminal_type !== 'won') {
      toast.success(`Moved to ${toStage.label}.`)
    }

    // A won deal goes straight into the wizard, so the grant is never left as
    // a bare header row. Dismissing it still leaves the stage change intact.
    if (toStage.terminal_type === 'won') {
      setWonDeal(res.opportunity as WonSubject)
    }

    // Only refetch if the current filter would actually exclude the card now
    // (open-only) — with "Include closed" selected it already belongs where it is.
    if (toStage.is_terminal && openOnly) void load()
  }

  const ownerName = (id: string) => employees.find((e) => e.id === id)?.name ?? '—'

  /* ---- list view ⋮ menu ---- */

  function checkDealRights(o: BoardCard) {
    if (!(o.id in canEditDeal)) {
      void supabase.rpc('fr_can_edit_deal', { p_opp: o.id }).then(({ data, error: err }) => {
        // If the check itself fails, show everything; the database still refuses what isn't allowed.
        setCanEditDeal((m) => ({ ...m, [o.id]: err ? true : data === true }))
      })
    }
    // A won deal's grant, and whether this person may change its status.
    if (stageOf(o.stage_id)?.terminal_type === 'won' && !(o.id in dealGrant)) {
      void (async () => {
        const { data: g } = await supabase.from('fr_grants').select('id, status')
          .eq('opportunity_id', o.id).is('deleted_at', null).limit(1).maybeSingle()
        if (!g) { setDealGrant((m) => ({ ...m, [o.id]: null })); return }
        const grant = g as { id: string; status: string }
        const { data: can, error: err } = await supabase.rpc('fr_can_edit_grant', { p_grant: grant.id })
        setDealGrant((m) => ({ ...m, [o.id]: { ...grant, canEdit: err ? true : can === true } }))
      })()
    }
  }

  /** A won deal's grant status, changed from the ⋮ menu; Undo puts the old one back. */
  async function changeGrantStatus(dealId: string, next: string, undoing = false) {
    const g = dealGrant[dealId]
    if (!g) return
    const before = g.status
    const res = await setGrantStatus(g.id, next, access.employeeId)
    if ('error' in res) { toast.error(res.error); return }
    setDealGrant((m) => ({ ...m, [dealId]: { ...g, status: res.status } }))
    if (undoing) { toast.success('Grant status put back.'); return }
    toast.success(`Grant marked ${statusLabel(res.status)}.`, { undo: () => void changeGrantStatus(dealId, before, true) })
  }

  async function addDealNote(o: BoardCard, text: string): Promise<boolean> {
    const { subject, body } = noteParts(text)
    const { data, error: err } = await supabase.from('fr_activities').insert({
      activity_type: 'note', parent_type: 'opportunity', parent_id: o.id,
      subject, body, activity_date: new Date().toISOString(), created_by: access.employeeId,
    }).select('id').single()
    if (err) { toast.error(err.message); return false }
    const id = (data as { id: string }).id
    toast.success(`Note added to ${o.name}.`, {
      undo: () => void supabase.from('fr_activities').update({ deleted_at: new Date().toISOString() }).eq('id', id)
        .then(({ error: e }) => (e ? toast.error(e.message) : toast.success('Note removed.'))),
    })
    return true
  }

  async function addCollaborator(o: BoardCard, userId: string, name: string) {
    const { data, error: err } = await supabase.from('fr_opportunity_collaborators')
      .insert({ opportunity_id: o.id, user_id: userId, added_by: access.employeeId })
      .select('id').single()
    if (err) {
      toast.error(err.message.includes('duplicate key') ? `${name} is already a collaborator.`
        : err.message.includes('row-level security') ? 'Only this deal\'s owners can add collaborators.'
          : err.message)
      return
    }
    const rowId = (data as { id: string }).id
    toast.success(`${name} added as a collaborator.`, {
      undo: () => void supabase.from('fr_opportunity_collaborators').delete().eq('id', rowId)
        .then(({ error: e }) => (e ? toast.error(e.message) : toast.success('Collaborator removed.'))),
    })
  }

  async function confirmDeleteDeal() {
    if (!deletingDeal) return
    setDeleteBusy(true)
    // fr_soft_delete checks the deal's owners and refuses a deal that has a grant.
    const { error: err } = await supabase.rpc('fr_soft_delete', { p_table: 'fr_opportunities', p_id: deletingDeal.id })
    setDeleteBusy(false)
    const gone = deletingDeal
    setDeletingDeal(null)
    if (err) { toast.error(err.message); return }
    setCards((prev) => (prev ?? []).filter((c) => c.id !== gone.id))
    toast.success('Deal deleted.')
  }

  function dealMenu(o: BoardCard): RowMenuItem[] {
    const note: RowMenuItem = { label: 'Add note', icon: <NotebookPen size={15} />, onSelect: () => setNoteFor(o.id) }
    // A won deal with a grant: its grant's status, for whoever may change the grant.
    const g = dealGrant[o.id]
    const grantStatus: RowMenuItem[] = g && g.canEdit ? [{
      label: 'Grant status', icon: <CircleCheck size={15} />,
      picker: { placeholder: 'Search statuses', current: g.status, options: STATUS_OPTIONS, onPick: (p) => void changeGrantStatus(o.id, p.value) },
    }] : []
    // Only the deal's owners (and the manager) change it; everyone else can still add a note.
    if (canEditDeal[o.id] === false) return [note, ...grantStatus]
    return [
      ...grantStatus,
      {
        label: 'Move stage', icon: <ArrowRightLeft size={15} />,
        picker: {
          placeholder: 'Search stages',
          current: o.stage_id,
          options: stages.map((s) => ({ value: s.id, label: s.label })),
          onPick: (p) => { const st = stages.find((s) => s.id === p.value); if (st) void requestMove(o, st) },
        },
      },
      note,
      {
        label: 'Add collaborator', icon: <UserPlus size={15} />,
        picker: {
          placeholder: 'Search people',
          options: team.filter((t) => t.id !== o.owner_user_id).map((t) => ({ value: t.id, label: t.name })),
          onPick: (p) => void addCollaborator(o, p.value, p.label),
        },
      },
      { label: 'Delete', icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeletingDeal(o) },
    ]
  }

  /* ---- list sorting: click a column for ascending, again for descending, again for none ---- */
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null)
  const cycleSort = (key: SortKey) => setSort((cur) =>
    !cur || cur.key !== key ? { key, dir: 'asc' } : cur.dir === 'asc' ? { key, dir: 'desc' } : null)
  const sortedCards = useMemo(() => {
    if (!cards || !sort) return cards
    const stageRank = (id: string) => stages.find((st) => st.id === id)?.sort_order ?? 99
    const text = (v: string | null | undefined) => (v ?? '').toLowerCase()
    const value = (o: BoardCard): string | number | null => {
      switch (sort.key) {
        case 'name': return text(o.name)
        case 'company': return text(o.fr_organisations?.name)
        case 'stage': return stageRank(o.stage_id)
        case 'amount': return dealValue(o, filters.weighted === 'on')
        case 'close': return o.expected_close_date ?? null
        case 'owner': return text(o.owner_name || ownerName(o.owner_user_id))
      }
    }
    const sign = sort.dir === 'asc' ? 1 : -1
    // Blanks always go last, whichever way the column is sorted.
    return [...cards].sort((a, b) => {
      const va = value(a), vb = value(b)
      if (va === null || va === '') return vb === null || vb === '' ? 0 : 1
      if (vb === null || vb === '') return -1
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))) * sign
    })
  }, [cards, sort, stages, employees, filters.weighted])
  const sortTh = (key: SortKey, label: string, width?: string) => (
    <th style={width ? { width } : undefined} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sortth" onClick={() => cycleSort(key)}>
        {label}
        {sort?.key === key ? (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
      </button>
    </th>
  )
  const stageOf = (id: string) => stages.find((s) => s.id === id)


  return (
    <div className={isBoard ? 'page page--board' : 'page'}>
      <div className="page__head page__head--tight">
        <div>
          <h1 className="page__title">Deals</h1>
          {cards === null || totals === null ? (
            <Skeleton height={14} width={280} />
          ) : (
            <p className="page__sub tn-num">
              {totals.count.toLocaleString('en-IN')} {openOnly ? 'open' : 'deals'} · {formatMoney(totals.total, moneyUnit)} · {formatMoney(totals.weighted, moneyUnit)} weighted
              {cards.length < totals.count ? ` · latest ${cards.length} shown` : ''}
            </p>
          )}
        </div>
        <div className="headactions">
        <div className="row" style={{ gap: 'var(--space-3)' }}>
          <div className="viewswitch">
            <button data-active={isBoard} onClick={() => setFilter('view', 'board')}>Board</button>
            <button data-active={!isBoard} onClick={() => setFilter('view', 'list')}>List</button>
          </div>
          <ExportMenu size="md" onExcel={exportExcel} />
          <Button iconLeft={<Plus size={15} />} data-write onClick={() => setFormOpen(true)}>Add deal</Button>
        </div>
          {/* Two small switches under the buttons, level with the totals line. */}
          <div className="filterswitches">
            {/* Lakhs or Crores for every figure on the page; click the picked one again for each figure's own size. */}
            <div className="unitpick" role="group" aria-label="Show money in">
              {(['L', 'Cr'] as const).map((u) => (
                <button key={u} type="button" data-on={moneyUnit === u || undefined} aria-pressed={moneyUnit === u}
                  title={u === 'L' ? 'Show all money in lakhs' : 'Show all money in crores'}
                  onClick={() => setFilter('unit', moneyUnit === u ? 'auto' : u === 'Cr' ? '' : u)}>
                  {u === 'L' ? 'Lakhs' : 'Crores'}
                </button>
              ))}
            </div>
            <Toggle quiet label="Weighted amount" checked={filters.weighted === 'on'} onChange={(on) => setFilter('weighted', on ? 'on' : '')} />
            <Toggle quiet label="Include HNI" checked={filters.hni === 'show'} onChange={(on) => setFilter('hni', on ? 'show' : '')} />
          </div>
        </div>
      </div>

      <div className="filterbar filterbar--compact filterbar--fit">
        <SearchInput value={filters.q} onChange={(v) => setFilter('q', v)} placeholder="Search" />
        <SearchSelect
          label="Owner"
          width={176}
          value={ownerSelectValue(filters.owner, access.employeeId)}
          options={[
            { value: ANY_OWNER, label: 'Anyone' },
            ...employees.map((e) => ({ value: e.id, label: e.name })),
            ...ownerNames
              .filter((n) => !employees.some((e) => e.name.trim().toLowerCase() === n.trim().toLowerCase()))
              .map((n) => ({ value: NAME_PREFIX + n, label: n })),
          ]}
          onChange={(v) => setFilter('owner', ownerParam(v, access.employeeId))}
        />
        <Select label="Category" style={{ width: 150 }} value={filters.capital_category} onChange={(e) => setFilter('capital_category', e.currentTarget.value)}>
          <option value="">All</option>
          {CAPITAL_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <BoxChecks buttons compact label="NBD / PM" options={DEAL_CATEGORIES} value={parseFyList(filters.deal_category)} onChange={(list) => setFilter('deal_category', joinFyList(list))} />
        <MultiSelect
          label="FY"
          width={130}
          options={fiscalYearOptions().map((fy) => ({ value: fy, label: fy }))}
          value={parseFyList(filters.fy)}
          onChange={(list) => setFilter('fy', joinFyList(list))}
        />
        <QuarterChecks value={parseFyList(filters.quarter)} onChange={(list) => setFilter('quarter', joinFyList(list))} />
        {/* Where the Status box was: a switch, a size up from the two in the header. */}
        {isBoard ? <BoardSortMenu value={boardSort} onChange={(v) => setFilter('sort', v === 'high' ? '' : v)} /> : null}
        <div className="filterbar__switch">
          <Toggle label="Include closed" checked={effectiveStatus === 'all'} onChange={(on) => setFilter('open', on ? 'all' : 'open')} />
        </div>
      </div>

      {error ? (
        <div className="card">
          <EmptyState
            title="Could not load deals"
            body={error}
            action={<Button variant="secondary" onClick={() => void load()}>Retry</Button>}
          />
        </div>
      ) : cards === null || stagesLoading ? (
        <TableSkeleton rows={8} cols={6} />
      ) : cards.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No deals yet"
            body="Every deal lives here. Add one to get started."
            action={<Button iconLeft={<Plus size={15} />} data-write onClick={() => setFormOpen(true)}>Add deal</Button>}
          />
        </div>
      ) : isBoard ? (
        <KanbanBoard stages={stages} cards={cards} sortBy={boardSort} weighted={filters.weighted === 'on'} unit={moneyUnit} onMove={(c, st) => void requestMove(c, st)} />
      ) : (
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {sortTh('name', 'Name')}
                {sortTh('company', 'Company', '180px')}
                {sortTh('stage', 'Stage', '170px')}
                {sortTh('amount', filters.weighted === 'on' ? 'Weighted' : 'Amount', '130px')}
                {sortTh('close', 'Close', '120px')}
                {sortTh('owner', 'Owner', '150px')}
                <th className="col-rowmenu" aria-label="Actions" data-write />
              </tr>
            </thead>
            <tbody>
              {(phone ? (sortedCards ?? cards).slice((page - 1) * PHONE_PAGE_SIZE, page * PHONE_PAGE_SIZE) : (sortedCards ?? cards)).map((o) => {
                const stage = stageOf(o.stage_id)
                return (
                  <Fragment key={o.id}>
                  <tr
                    className="is-clickable"
                    onClick={() => navigate({ to: '/opportunities/$id', params: { id: o.id } })}
                  >
                    <td>
                      <Link
                        to="/opportunities/$id"
                        params={{ id: o.id }}
                        className="celllink"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {o.name}
                      </Link>
                      {o.is_confidential ? <> <Badge tone="outline">Confidential</Badge></> : null}
                    </td>
                    <td className="muted">
                      {o.fr_organisations ? (
                        <Link
                          to="/organisations/$id"
                          params={{ id: o.fr_organisations.id }}
                          className="celllink"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {o.fr_organisations.name}
                        </Link>
                      ) : '—'}
                    </td>
                    <td>
                      <StageBadge stageId={stage?.id} label={stage?.label} />
                    </td>
                    <td className="tn-num">{formatMoney(dealValue(o, filters.weighted === 'on'), moneyUnit)}</td>
                    <td className="tn-num muted">{formatDate(o.expected_close_date)}</td>
                    <td className="muted">{o.owner_name || ownerName(o.owner_user_id)}</td>
                    <td className="col-rowmenu" data-write onClick={(e) => e.stopPropagation()}>
                      <RowMenu name={o.name} items={dealMenu(o)} onOpen={() => checkDealRights(o)} />
                    </td>
                  </tr>
                  {noteFor === o.id ? (
                    <NoteRow colSpan={7} label={`Note on ${o.name}`} onSave={(text) => addDealNote(o, text)} onClose={() => setNoteFor(null)} />
                  ) : null}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {phone && !isBoard && cards && cards.length > 0 ? (
        <Pagination
          page={page}
          pageSize={PHONE_PAGE_SIZE}
          total={cards.length}
          onPage={(p) => { setFilter('page', String(p)); window.scrollTo(0, 0) }}
        />
      ) : null}

      <OpportunityForm
        open={formOpen}
        opportunity={null}
        onClose={() => setFormOpen(false)}
        onSaved={(opp) => navigate({ to: '/opportunities/$id', params: { id: opp.id } })}
      />

      <GrantWizard
        open={wonDeal !== null}
        opportunity={wonDeal}
        onClose={() => setWonDeal(null)}
        onCreated={(grantId) => navigate({ to: '/grants/$id', params: { id: grantId } })}
      />

      <ConfirmDialog
        open={deletingDeal !== null}
        title={`Delete ${deletingDeal?.name ?? 'this deal'}?`}
        body="It will be removed from the tool. A deal that has a grant can't be deleted."
        confirmLabel="Delete"
        destructive
        busy={deleteBusy}
        onConfirm={() => void confirmDeleteDeal()}
        onCancel={() => setDeletingDeal(null)}
      />

      <StageMoveDialog
        open={pendingMove !== null}
        toStage={pendingMove?.toStage ?? null}
        opportunityId={pendingMove?.card.id ?? null}
        opportunityName={pendingMove?.card.name ?? ''}
        busy={moving}
        onCancel={() => setPendingMove(null)}
        onConfirm={(extras) => {
          if (pendingMove) void commitMove(pendingMove.card, pendingMove.toStage, extras)
        }}
      />
    </div>
  )
}
