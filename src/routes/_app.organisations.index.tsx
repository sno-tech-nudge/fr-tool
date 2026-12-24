import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { Briefcase, NotebookPen, Plus, Trash2, UserPlus, UserRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  Badge, Button, ConfirmDialog, EmptyState, Pagination, SearchInput, Select, TableSkeleton, Toggle, useToast,
} from '../components/ui'
import { OrganisationForm, type Organisation } from '../components/organisations/OrganisationForm'
import { ContactForm } from '../components/contacts/ContactForm'
import { RowMenu } from '../components/RowMenu'
import { NoteRow, noteParts } from '../components/NoteRow'
import { OpportunityForm } from '../components/opportunities/OpportunityForm'
import { useAccess } from '../lib/accessContext'
import { DONOR_TYPES, RELATIONSHIP_STATUSES, labelOf, relationshipTone } from '../lib/enums'
import { formatMoney } from '../lib/format'
import { useEmployees } from '../hooks/useEmployees'
import { useUrlFilters } from '../hooks/useUrlFilters'
import { restoreFilters, useRememberFilters } from '../lib/rememberedFilters'
import { SearchSelect } from '../components/SearchSelect'
import { useHniOrgIds } from '../lib/hni'
import { SortTh, parseSort } from '../components/SortHeader'

export const Route = createFileRoute('/_app/organisations/')({
  beforeLoad: (opts) => restoreFilters('companies', '/organisations', opts),
  component: OrganisationsPage,
})

const PAGE_SIZE = 50
const DEFAULTS = { q: '', donor_type: '', relationship_status: '', owner: '', page: '1', hni: '', sort: '' }

const SELECT_COLS =
  'id, name, normalized_name, website_domain, donor_type, segment, geography_city, ' +
  'geography_state, geography_country, csr_budget_annual_inr, csr_focus_areas, ' +
  'relationship_status, relationship_owner_user_id, relationship_owner_name, confidential, description, notes'

function OrganisationsPage() {
  useRememberFilters('companies')
  const navigate = useNavigate()
  const { employees } = useEmployees()
  const { filters, setFilter } = useUrlFilters(DEFAULTS)

  const [rows, setRows] = useState<Organisation[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const toast = useToast()
  // The ⋮ menu: a new contact at this company, or delete the company.
  const [contactFor, setContactFor] = useState<Organisation | null>(null)
  const [deleting, setDeleting] = useState<Organisation | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [dealFor, setDealFor] = useState<Organisation | null>(null)
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const access = useAccess()

  type OwnerFields = { relationship_owner_name: string | null; relationship_owner_user_id: string | null }
  async function saveOwner(id: string, fields: OwnerFields): Promise<boolean> {
    const { data, error: err } = await supabase.from('fr_organisations')
      .update({ ...fields, updated_by: access.employeeId })
      .eq('id', id).select(SELECT_COLS).single()
    if (err) { toast.error(err.message); return false }
    setRows((list) => (list ?? []).map((r) => (r.id === id ? (data as unknown as Organisation) : r)))
    return true
  }
  /** Owner changed straight from the menu; Undo puts the old one back. */
  async function setOwner(o: Organisation, name: string) {
    const before: OwnerFields = {
      relationship_owner_name: o.relationship_owner_name ?? null,
      relationship_owner_user_id: o.relationship_owner_user_id,
    }
    const ok = await saveOwner(o.id, {
      relationship_owner_name: name,
      relationship_owner_user_id: employees.find((e) => e.name.toLowerCase() === name.toLowerCase())?.id ?? null,
    })
    if (!ok) return
    toast.success(`Owner changed to ${name}.`, {
      undo: () => void saveOwner(o.id, before).then((back) => { if (back) toast.success('Owner put back.') }),
    })
  }

  /** A note on the company, the same as one logged on its Activity tab. */
  async function addNote(o: Organisation, text: string): Promise<boolean> {
    const { subject, body } = noteParts(text)
    const { data, error: err } = await supabase.from('fr_activities').insert({
      activity_type: 'note', parent_type: 'organisation', parent_id: o.id,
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

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    // fr_soft_delete refuses observers, and companies that still have deals or grants.
    const { error: err } = await supabase.rpc('fr_soft_delete', { p_table: 'fr_organisations', p_id: deleting.id })
    setDeleteBusy(false)
    const gone = deleting
    setDeleting(null)
    if (err) { toast.error(err.message); return }
    setRows((list) => (list ?? []).filter((r) => r.id !== gone.id))
    setTotal((t) => Math.max(0, t - 1))
    toast.success('Company deleted.')
  }

  const page = Math.max(1, Number(filters.page) || 1)

  // The owner filter is a name; a link saved before names holds a person's id.
  const ownerFilter = /^[0-9a-f-]{36}$/i.test(filters.owner)
    ? employees.find((e) => e.id === filters.owner)?.name ?? ''
    : filters.owner
  const [ownerNames, setOwnerNames] = useState<string[]>([])
  useEffect(() => {
    void supabase.from('fr_org_owner_names').select('name').then(({ data }) =>
      setOwnerNames(((data ?? []) as Array<{ name: string }>).map((r) => r.name)))
  }, [])
  const ownerOptions = useMemo(() => {
    const team = employees.map((e) => e.name)
    const seen = new Set(team.map((n) => n.toLowerCase()))
    const others = ownerNames.filter((n) => !seen.has(n.toLowerCase())).sort((a, b) => a.localeCompare(b))
    return [{ value: '', label: 'Anyone' }, ...[...team, ...others].map((n) => ({ value: n, label: n }))]
  }, [employees, ownerNames])

  // HNI companies ("HNI_…" and "Unassigned (Zoho import)") are left out unless Include HNI is on.
  const hniIds = useHniOrgIds()
  const hniReady = filters.hni === 'show' || hniIds !== null

  const load = useCallback(async () => {
    setRows(null)
    setError(null)

    let q = supabase
      .from('fr_organisations')
      .select(SELECT_COLS, { count: 'exact' })
      .is('deleted_at', null)

    if (filters.q) q = q.ilike('name', `%${filters.q}%`)
    if (filters.donor_type) q = q.eq('donor_type', filters.donor_type)
    if (filters.relationship_status) q = q.eq('relationship_status', filters.relationship_status)
    if (ownerFilter) q = q.eq('relationship_owner_name', ownerFilter)
    if (filters.hni !== 'show' && hniIds?.length) q = q.not('id', 'in', `(${hniIds.join(',')})`)

    // Explicit range, never an unbounded read — PostgREST silently caps at 1,000.
    const { data, error: err, count } = await q
      .order(parseSort(filters.sort)?.col ?? 'name', { ascending: parseSort(filters.sort)?.ascending ?? true, nullsFirst: false })
      .order('name')
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)

    if (err) { setError(err.message); setRows([]); return }
    setRows((data ?? []) as unknown as Organisation[])
    setTotal(count ?? 0)
  }, [filters.q, filters.donor_type, filters.relationship_status, ownerFilter, page, filters.hni, hniIds, filters.sort])

  useEffect(() => { if (hniReady) void load() }, [load, hniReady])

  const ownerName = (o: Organisation) =>
    o.relationship_owner_name || employees.find((e) => e.id === o.relationship_owner_user_id)?.name || '—'

  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">Companies</h1>
        <Button iconLeft={<Plus size={15} />} data-write onClick={() => setFormOpen(true)}>Add company</Button>
      </div>

      <div className="filterbar">
        <SearchInput
          value={filters.q}
          onChange={(v) => setFilter('q', v)}
          placeholder="Search by name"
        />
        <Select label="Donor type" value={filters.donor_type} onChange={(e) => setFilter('donor_type', e.currentTarget.value)}>
          <option value="">All</option>
          {DONOR_TYPES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <Select label="Status" value={filters.relationship_status} onChange={(e) => setFilter('relationship_status', e.currentTarget.value)}>
          <option value="">All</option>
          {RELATIONSHIP_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <SearchSelect
          label="Owner"
          width={190}
          value={ownerFilter}
          options={ownerOptions}
          onChange={(v) => setFilter('owner', v)}
        />
        {/* The HNI switch sits at the right end of the row, level with the box labels. */}
        <div className="filterbar__right">
          <Toggle quiet label="Include HNI" checked={filters.hni === 'show'} onChange={(on) => setFilter('hni', on ? 'show' : '')} />
        </div>
      </div>

      {error ? (
        <div className="card">
          <EmptyState
            title="Could not load companies"
            body={error}
            action={<Button variant="secondary" onClick={() => void load()}>Retry</Button>}
          />
        </div>
      ) : rows === null ? (
        <TableSkeleton rows={8} cols={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No companies found"
            body="Every donor, corporate and foundation lives here. Adjust the filters or add the first one."
            action={<Button iconLeft={<Plus size={15} />} data-write onClick={() => setFormOpen(true)}>Add company</Button>}
          />
        </div>
      ) : (
        <>
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <SortTh label="Name" col="name" sort={filters.sort} onSort={(v) => setFilter('sort', v)} />
                  <SortTh label="Donor type" col="donor_type" width="160px" sort={filters.sort} onSort={(v) => setFilter('sort', v)} />
                  <SortTh label="Status" col="relationship_status" width="150px" sort={filters.sort} onSort={(v) => setFilter('sort', v)} />
                  <SortTh label="Owner" col="relationship_owner_name" width="170px" sort={filters.sort} onSort={(v) => setFilter('sort', v)} />
                  <SortTh label="CSR budget" col="csr_budget_annual_inr" width="150px" sort={filters.sort} onSort={(v) => setFilter('sort', v)} />
                  <SortTh label="Location" col="geography_city" width="140px" sort={filters.sort} onSort={(v) => setFilter('sort', v)} />
                  <th className="col-rowmenu" aria-label="Actions" data-write />
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <Fragment key={o.id}>
                  <tr
                    className="is-clickable"
                    onClick={() => navigate({ to: '/organisations/$id', params: { id: o.id } })}
                  >
                    <td>
                      <Link
                        to="/organisations/$id"
                        params={{ id: o.id }}
                        className="celllink"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {o.name}
                      </Link>
                      {o.confidential ? <> <Badge tone="outline">Confidential</Badge></> : null}
                    </td>
                    <td>{labelOf(DONOR_TYPES, o.donor_type)}</td>
                    <td>
                      <Badge tone={relationshipTone(o.relationship_status)}>
                        {labelOf(RELATIONSHIP_STATUSES, o.relationship_status)}
                      </Badge>
                    </td>
                    <td className="muted">{ownerName(o)}</td>
                    <td className="tn-num">
                      {o.csr_budget_annual_inr ? formatMoney(o.csr_budget_annual_inr) : <span className="faint">—</span>}
                    </td>
                    <td className="muted">
                      {o.geography_city || o.geography_state || o.geography_country || '—'}
                    </td>
                    <td className="col-rowmenu" data-write onClick={(e) => e.stopPropagation()}>
                      <RowMenu name={o.name} items={[
                        { label: 'Add contact', icon: <UserPlus size={15} />, onSelect: () => setContactFor(o) },
                        { label: 'Add deal', icon: <Briefcase size={15} />, onSelect: () => setDealFor(o) },
                        {
                          label: 'Change owner', icon: <UserRound size={15} />,
                          picker: {
                            placeholder: 'Search people',
                            current: ownerName(o),
                            options: ownerOptions.filter((x) => x.value).map((x) => ({ value: x.value, label: x.label })),
                            onPick: (p) => void setOwner(o, p.value),
                          },
                        },
                        { label: 'Add note', icon: <NotebookPen size={15} />, onSelect: () => setNoteFor(o.id) },
                        { label: 'Delete', icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(o) },
                      ]} />
                    </td>
                  </tr>
                  {noteFor === o.id ? (
                    <NoteRow colSpan={7} label={`Note on ${o.name}`} onSave={(text) => addNote(o, text)} onClose={() => setNoteFor(null)} />
                  ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPage={(p) => setFilter('page', String(p))}
          />
        </>
      )}

      <ContactForm
        open={contactFor !== null}
        contact={null}
        lockedOrganisationId={contactFor?.id ?? null}
        organisationName={contactFor?.name ?? null}
        onClose={() => setContactFor(null)}
        onSaved={() => { /* the form shows its own message */ }}
      />
      <OpportunityForm
        open={dealFor !== null}
        opportunity={null}
        defaultOrganisationId={dealFor?.id ?? null}
        onClose={() => setDealFor(null)}
        onSaved={(opp) => navigate({ to: '/opportunities/$id', params: { id: opp.id } })}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? 'this company'}?`}
        body="It will be removed from the tool. A company that still has deals or grants can't be deleted."
        confirmLabel="Delete"
        destructive
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />

      <OrganisationForm
        open={formOpen}
        organisation={null}
        onClose={() => setFormOpen(false)}
        onSaved={(org) => navigate({ to: '/organisations/$id', params: { id: org.id } })}
      />
    </div>
  )
}
