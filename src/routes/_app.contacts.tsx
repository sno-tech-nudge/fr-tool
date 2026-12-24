import { Fragment, useCallback, useEffect, useState } from 'react'
import { Link, createFileRoute, useRouterState } from '@tanstack/react-router'
import { ImageUp, Mail, NotebookPen, Plus, Tag, Trash2, UserRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  Badge, Button, ConfirmDialog, EmptyState, Pagination, SearchInput, Select, TableSkeleton, useToast,
} from '../components/ui'
import { ContactForm, type Contact, type ContactPrefill } from '../components/contacts/ContactForm'
import { ContactScanDrawer } from '../components/contacts/ContactScanDrawer'
import type { ContactCardFields } from '../lib/documents'
import { SENIORITIES, labelOf } from '../lib/enums'
import { useUrlFilters } from '../hooks/useUrlFilters'
import { sanitizeSearch } from '../lib/query'
import { restoreFilters, useRememberFilters } from '../lib/rememberedFilters'
import { SearchSelect } from '../components/SearchSelect'
import { CustomiseMenu } from '../components/reports/CustomiseMenu'
import { useDashboardPrefs } from '../hooks/useDashboardPrefs'
import { useAccess } from '../lib/accessContext'
import { RowMenu, type RowMenuItem } from '../components/RowMenu'
import { NoteRow } from '../components/NoteRow'
import { useEmployees } from '../hooks/useEmployees'
import { formatDate } from '../lib/format'
import { ContactQuickEdit } from '../components/contacts/ContactQuickEdit'

export const Route = createFileRoute('/_app/contacts')({
  beforeLoad: (opts) => restoreFilters('contacts', '/contacts', opts, ['contact']),
  component: ContactsPage,
})

const PAGE_SIZE = 50
const DEFAULTS = { q: '', seniority: '', owner: '', page: '1' }

/** Columns a person can show or hide; Name is always shown. */
const COLUMNS = [
  { key: 'company', label: 'Company' },
  { key: 'designation', label: 'Designation' },
  { key: 'seniority', label: 'Seniority' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'location', label: 'Location' },
  { key: 'owner', label: 'Relationship owner' },
  { key: 'tags', label: 'Tags' },
]
const HIDDEN_BY_DEFAULT = ['phone', 'linkedin', 'location', 'owner', 'tags']

/** A LinkedIn address typed without https:// still opens. */
const withScheme = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)

type ContactRow = Contact & {
  fr_organisations: { id: string; name: string } | null
}

/**
 * Link the card's employer only when exactly one organisation matches. Two
 * candidates means a guess, and a contact filed under the wrong donor is
 * harder to notice than an empty field.
 */
async function matchOrganisation(name: string | null): Promise<string> {
  if (!name?.trim()) return ''
  const { data } = await supabase
    .from('fr_organisations')
    .select('id')
    .is('deleted_at', null)
    .ilike('name', `%${sanitizeSearch(name.trim())}%`)
    .limit(2)
  return data?.length === 1 ? (data[0] as { id: string }).id : ''
}

/** Whatever the card carried that has no field of its own. */
function leftoverNotes(f: ContactCardFields, orgLinked: boolean): string {
  const bits: string[] = []
  if (f.organisation_name && !orgLinked) bits.push(`Company on card: ${f.organisation_name}`)
  if (f.website) bits.push(f.website)
  if (f.address) bits.push(f.address)
  return bits.join('\n')
}

function ContactsPage() {
  useRememberFilters('contacts', ['contact'])
  const { filters, setFilter } = useUrlFilters(DEFAULTS)
  // Owner names as written on contacts, for the filter (counted in the database).
  const [ownerNames, setOwnerNames] = useState<string[]>([])
  useEffect(() => {
    void supabase.from('fr_contact_owner_names').select('name').order('name')
      .then(({ data }) => setOwnerNames(((data ?? []) as Array<{ name: string }>).map((r) => r.name)))
  }, [])

  const [rows, setRows] = useState<ContactRow[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
  const [editing, setEditing] = useState<Contact | null>(null)
  const [prefill, setPrefill] = useState<ContactPrefill | null>(null)
  const [cardPath, setCardPath] = useState<string | null>(null)
  const toast = useToast()
  const access = useAccess()
  const cols = useDashboardPrefs('contacts_columns', HIDDEN_BY_DEFAULT)
  const show = cols.shown
  const [quick, setQuick] = useState<{ contact: ContactRow; mode: 'owner' | 'tags' } | null>(null)
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const { employees } = useEmployees()
  const [deleting, setDeleting] = useState<ContactRow | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [focusNotes, setFocusNotes] = useState(false)

  const page = Math.max(1, Number(filters.page) || 1)

  const load = useCallback(async () => {
    setRows(null)
    setError(null)

    let q = supabase
      .from('fr_contacts')
      .select('*, fr_organisations(id, name)', { count: 'exact' })
      .is('deleted_at', null)

    if (filters.q) {
      // Match either the person's name or their email.
      const s = sanitizeSearch(filters.q)
      q = q.or(`full_name.ilike.%${s}%,email.ilike.%${s}%`)
    }
    if (filters.seniority) q = q.eq('seniority', filters.seniority)
    if (filters.owner) q = q.eq('relationship_owner_name', filters.owner)

    const { data, error: err, count } = await q
      .order('full_name')
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)

    if (err) { setError(err.message); setRows([]); return }
    setRows((data ?? []) as unknown as ContactRow[])
    setTotal(count ?? 0)
  }, [filters.q, filters.seniority, filters.owner, page])

  /** Saves one or two fields from the row menu and puts the saved row in place. */
  async function patchContact(id: string, patch: Partial<Contact>): Promise<boolean> {
    const { data, error: err } = await supabase.from('fr_contacts')
      .update({ ...patch, updated_by: access.employeeId }).eq('id', id).select().single()
    if (err) { toast.error(err.message); return false }
    replaceRow(data as Contact)
    return true
  }

  async function setOwner(c: ContactRow, name: string) {
    const before = c.relationship_owner_name ?? null
    if (!(await patchContact(c.id, { relationship_owner_name: name }))) return
    toast.success(`Owner changed to ${name}.`, {
      undo: () => void patchContact(c.id, { relationship_owner_name: before }).then((ok) => { if (ok) toast.success('Owner put back.') }),
    })
  }

  /** A note goes on the end of the contact's Notes, dated, as before. */
  async function addNote(c: ContactRow, text: string): Promise<boolean> {
    const before = c.notes ?? null
    const line = `${formatDate(new Date().toISOString())}: ${text}`
    if (!(await patchContact(c.id, { notes: before?.trim() ? `${before.trimEnd()}\n${line}` : line }))) return false
    toast.success(`Note added to ${c.full_name}.`, {
      undo: () => void patchContact(c.id, { notes: before }).then((ok) => { if (ok) toast.success('Note removed.') }),
    })
    return true
  }

  // Team members first, then other owners' names, no repeats.
  const ownerPick = [
    ...employees.map((e) => e.name),
    ...ownerNames.filter((n) => !employees.some((e) => e.name.toLowerCase() === n.toLowerCase())),
  ].map((n) => ({ value: n, label: n }))

  function contactMenu(c: ContactRow): RowMenuItem[] {
    const items: RowMenuItem[] = [
      {
        label: 'Change owner', icon: <UserRound size={15} />,
        picker: {
          placeholder: 'Search people',
          current: c.relationship_owner_name ?? null,
          options: ownerPick,
          onPick: (p) => void setOwner(c, p.value),
        },
      },
      { label: 'Add tags', icon: <Tag size={15} />, onSelect: () => setQuick({ contact: c, mode: 'tags' }) },
      { label: 'Add note', icon: <NotebookPen size={15} />, onSelect: () => setNoteFor(c.id) },
    ]
    if (c.email) items.push({ label: 'Send email', icon: <Mail size={15} />, onSelect: () => { window.location.href = `mailto:${c.email}` } })
    items.push({ label: 'Delete', icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(c) })
    return items
  }
  const colCount = 2 + (['company', 'designation', 'seniority', 'email', 'phone', 'linkedin', 'location', 'owner', 'tags'] as const)
    .filter((k) => show(k)).length

  /** A saved contact replaces its row; the company link stays. */
  function replaceRow(saved: Contact) {
    setRows((list) => (list ?? []).map((r) => (r.id === saved.id ? { ...r, ...saved } : r)))
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    const { error: err } = await supabase.from('fr_contacts')
      .update({ deleted_at: new Date().toISOString(), updated_by: access.employeeId })
      .eq('id', deleting.id).select().single()
    setDeleteBusy(false)
    if (err) { toast.error(err.message); return }
    setRows((list) => (list ?? []).filter((r) => r.id !== deleting.id))
    setTotal((t) => Math.max(0, t - 1))
    toast.success('Contact deleted.')
    setDeleting(null)
  }

  useEffect(() => { void load() }, [load])

  // Arriving via a `?contact=<id>` link (e.g. from an organisation's Contacts
  // tab) opens that person's edit drawer directly, independent of whatever
  // page/filters the directory itself is on.
  const linkedContactId = useRouterState({
    // The route has no validateSearch schema, so TanStack types `search` as
    // `{}` — the same untyped-search situation useUrlFilters works around.
    select: (s) => {
      const search = s.location.search as Record<string, unknown>
      return typeof search.contact === 'string' ? search.contact : null
    },
  })
  useEffect(() => {
    if (!linkedContactId) return
    let active = true
    ;(async () => {
      const { data } = await supabase.from('fr_contacts').select('*').eq('id', linkedContactId).maybeSingle()
      if (active && data) { setEditing(data as Contact); setFormOpen(true) }
    })()
    return () => { active = false }
  }, [linkedContactId])

  function openAdd() {
    setEditing(null)
    setPrefill(null)
    setCardPath(null)
    setFormOpen(true)
  }

  function closeForm() {
    setFormOpen(false)
    setFocusNotes(false)
    setPrefill(null)
    setCardPath(null)
  }

  async function openFromCard(fields: ContactCardFields, path: string) {
    const organisationId = await matchOrganisation(fields.organisation_name)
    setEditing(null)
    setCardPath(path)
    setPrefill({
      organisation_id: organisationId,
      full_name: fields.full_name ?? '',
      designation: fields.designation ?? '',
      email: fields.email ?? '',
      phone: fields.phone ?? '',
      linkedin_url: fields.linkedin_url ?? '',
      notes: leftoverNotes(fields, Boolean(organisationId)),
    })
    setScanOpen(false)
    setFormOpen(true)
  }

  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">Contacts</h1>
        <div className="row" style={{ gap: 'var(--space-3)' }}>
          <Button
            variant="secondary"
            iconLeft={<ImageUp size={15} />}
            onClick={() => setScanOpen(true)}
          >
            Upload contact
          </Button>
          <Button iconLeft={<Plus size={15} />} data-write onClick={openAdd}>Add contact</Button>
        </div>
      </div>

      <div className="filterbar">
        <SearchInput
          value={filters.q}
          onChange={(v) => setFilter('q', v)}
          placeholder="Search name or email"
        />
        <Select label="Seniority" value={filters.seniority} onChange={(e) => setFilter('seniority', e.currentTarget.value)}>
          <option value="">All</option>
          {SENIORITIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <SearchSelect
          label="Relationship owner"
          width={200}
          value={filters.owner}
          options={[{ value: '', label: 'Anyone' }, ...ownerNames.map((n) => ({ value: n, label: n }))]}
          onChange={(v) => setFilter('owner', v)}
        />
        <div className="filterbar__end">
          <CustomiseMenu
            label="Columns"
            widgets={COLUMNS}
            hidden={cols.prefs.hidden}
            onChange={cols.setHidden}
            onReset={cols.reset}
          />
        </div>
      </div>

      {error ? (
        <div className="card">
          <EmptyState
            title="Could not load contacts"
            body={error}
            action={<Button variant="secondary" onClick={() => void load()}>Retry</Button>}
          />
        </div>
      ) : rows === null ? (
        <TableSkeleton rows={8} cols={5} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No contacts found"
            body="Contacts are the people behind each donor company. Adjust the filters or add one."
            action={<Button iconLeft={<Plus size={15} />} data-write onClick={openAdd}>Add contact</Button>}
          />
        </div>
      ) : (
        <>
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  {show('company') ? <th style={{ width: '220px' }}>Company</th> : null}
                  {show('designation') ? <th>Designation</th> : null}
                  {show('seniority') ? <th style={{ width: '160px' }}>Seniority</th> : null}
                  {show('email') ? <th style={{ width: '220px' }}>Email</th> : null}
                  {show('phone') ? <th>Phone</th> : null}
                  {show('linkedin') ? <th>LinkedIn</th> : null}
                  {show('location') ? <th>Location</th> : null}
                  {show('owner') ? <th>Relationship owner</th> : null}
                  {show('tags') ? <th>Tags</th> : null}
                  <th className="col-rowmenu" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <Fragment key={c.id}>
                  <tr
                    className="is-clickable"
                    onClick={() => { setEditing(c); setFocusNotes(false); setFormOpen(true) }}
                  >
                    <td>
                      {c.full_name}
                      {c.is_primary ? <> <Badge tone="brown">Primary</Badge></> : null}
                    </td>
                    {show('company') ? <td>
                      {c.fr_organisations ? (
                        <Link
                          to="/organisations/$id"
                          params={{ id: c.fr_organisations.id }}
                          className="celllink"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {c.fr_organisations.name}
                        </Link>
                      ) : <span className="faint">—</span>}
                    </td> : null}
                    {show('designation') ? <td className="muted">
                      {c.designation
                        ? <span className="cellclip" title={c.designation}>{c.designation}</span>
                        : '—'}
                    </td> : null}
                    {show('seniority') ? <td>{labelOf(SENIORITIES, c.seniority)}</td> : null}
                    {show('email') ? <td className="muted">{c.email ?? '—'}</td> : null}
                    {show('phone') ? <td className="muted">{c.phone ?? '—'}</td> : null}
                    {show('linkedin') ? <td>
                      {c.linkedin_url
                        ? <a href={withScheme(c.linkedin_url)} target="_blank" rel="noopener noreferrer" className="celllink" onClick={(e) => e.stopPropagation()}>Profile</a>
                        : <span className="faint">—</span>}
                    </td> : null}
                    {show('location') ? <td className="muted">{c.location || '—'}</td> : null}
                    {show('owner') ? <td className="muted">{c.relationship_owner_name || '—'}</td> : null}
                    {show('tags') ? <td>
                      {c.tags?.length
                        ? <span className="cellclip celltags" title={c.tags.join(', ')}>
                            {c.tags.map((t) => <Badge key={t} tone="outline">{t}</Badge>)}
                          </span>
                        : <span className="faint">—</span>}
                    </td> : null}
                    <td className="col-rowmenu" onClick={(e) => e.stopPropagation()}>
                      <RowMenu name={c.full_name} items={contactMenu(c)} />
                    </td>
                  </tr>
                  {noteFor === c.id ? (
                    <NoteRow colSpan={colCount} label={`Note on ${c.full_name}`} onSave={(text) => addNote(c, text)} onClose={() => setNoteFor(null)} />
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

      <ContactScanDrawer
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onEnterManually={() => { setScanOpen(false); openAdd() }}
        onExtracted={(fields, path) => void openFromCard(fields, path)}
      />

      <ContactForm
        open={formOpen}
        contact={editing}
        prefill={prefill}
        cardImagePath={cardPath}
        onClose={closeForm}
        focusNotes={focusNotes}
        onSaved={() => void load()}
        onDeleted={() => void load()}
      />

      <ContactQuickEdit
        contact={quick?.contact ?? null}
        mode={quick?.mode ?? null}
        ownerNames={ownerNames}
        onClose={() => setQuick(null)}
        onSaved={replaceRow}
      />

      <ConfirmDialog
        open={!!deleting}
        title={`Delete ${deleting?.full_name ?? 'this contact'}?`}
        body="It will be removed from the tool."
        confirmLabel="Delete"
        destructive
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
