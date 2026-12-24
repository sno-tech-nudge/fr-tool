import { useCallback, useEffect, useState } from 'react'
import { Link, createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, ExternalLink, Pencil, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  Badge, Button, EmptyState, Skeleton, TableSkeleton,
} from '../components/ui'
import { OrganisationForm, type Organisation } from '../components/organisations/OrganisationForm'
import { RelationshipBadge } from '../components/organisations/RelationshipBadge'
import { StageBadge } from '../components/StageBadge'
import { DeleteRecord } from '../components/DeleteRecord'
import { ContactForm, type Contact } from '../components/contacts/ContactForm'
import { ActivityFeed } from '../components/ActivityFeed'
import { OrgNewsTab } from '../components/organisations/OrgNewsTab'
import { CompanyDocuments } from '../components/documents/CompanyDocuments'
import { AccountOverview } from '../components/organisations/AccountOverview'
import {
  DONOR_TYPES, GRANT_STATUSES, SENIORITIES,
  labelOf,
} from '../lib/enums'
import { formatDate, formatMoney } from '../lib/format'
import { collectionPct } from '../lib/grants'
import { useEmployees } from '../hooks/useEmployees'

export const Route = createFileRoute('/_app/organisations/$id')({ component: OrganisationDetail })

type Tab = 'overview' | 'contacts' | 'opportunities' | 'documents' | 'activity' | 'news'

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'opportunities', label: 'Deals & grants' },
  { key: 'documents', label: 'Documents' },
  { key: 'activity', label: 'Activity' },
  { key: 'news', label: 'News' },
]

/**
 * The three header figures. Open pipeline and secured both come from
 * opportunities rather than grants: a won deal is secured the moment it is
 * won, and most of the migrated history has no grant record behind it yet.
 */
type Summary = {
  openPipeline: number
  secured: number
  contacts: number
}

function OrganisationDetail() {
  const { id } = Route.useParams()
  const { employees } = useEmployees()

  const [org, setOrg] = useState<Organisation | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  // A link can open a tab directly (?tab=activity), e.g. from a mention.
  const tabParam = useRouterState({ select: (s) => (s.location.search as Record<string, unknown>).tab })
  useEffect(() => {
    // Old links to the Grants tab open Deals & grants.
    const raw: unknown = tabParam
    const asked = raw === 'grants' ? 'opportunities' : raw
    if (typeof asked === 'string' && TABS.some((t) => t.key === asked)) setTab(asked as Tab)
  }, [tabParam])
  const [editOpen, setEditOpen] = useState(false)
  const navigate = useNavigate()
  const [summary, setSummary] = useState<Summary | null>(null)

  const loadSummary = useCallback(async () => {
    const [opps, contactCount] = await Promise.all([
      supabase
        .from('fr_opportunities')
        .select('amount_inr, fr_pipeline_stages(terminal_type)')
        .eq('organisation_id', id)
        .is('deleted_at', null),
      supabase
        .from('fr_contacts')
        .select('id', { count: 'exact', head: true })
        .eq('organisation_id', id)
        .is('deleted_at', null),
    ])

    const rows = (opps.data ?? []) as unknown as Array<{
      amount_inr: number | null
      fr_pipeline_stages: { terminal_type: string | null } | null
    }>

    setSummary({
      openPipeline: rows
        .filter((o) => !o.fr_pipeline_stages?.terminal_type)
        .reduce((s, o) => s + Number(o.amount_inr ?? 0), 0),
      secured: rows
        .filter((o) => o.fr_pipeline_stages?.terminal_type === 'won')
        .reduce((s, o) => s + Number(o.amount_inr ?? 0), 0),
      contacts: contactCount.count ?? 0,
    })
  }, [id])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('fr_organisations')
      .select('*')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle()
    setLoading(false)
    if (err) { setError(err.message); return }
    if (!data) { setError('not-found'); return }
    setOrg(data as Organisation)
  }, [id])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void loadSummary() }, [loadSummary])

  if (loading) {
    return (
      <div className="page stack">
        <Skeleton height={14} width={120} />
        <Skeleton height={28} width="35%" />
        <Skeleton height={160} />
      </div>
    )
  }

  if (error || !org) {
    return (
      <div className="page">
        <Link to="/organisations" className="backlink"><ArrowLeft size={14} /> Companies</Link>
        <div className="card">
          <EmptyState
            title={error === 'not-found' ? 'Company not found' : 'Could not load this company'}
            body={
              error === 'not-found'
                ? 'It may have been deleted, or it is confidential and owned by someone else.'
                : error ?? undefined
            }
            action={<Button variant="secondary" onClick={() => void load()}>Retry</Button>}
          />
        </div>
      </div>
    )
  }

  const ownerName = org.relationship_owner_name
    || employees.find((e) => e.id === org.relationship_owner_user_id)?.name || '—'

  return (
    <div className="page">
      <Link to="/organisations" className="backlink"><ArrowLeft size={14} /> Companies</Link>

      <header className="rechead">
        <div className="rechead__top">
          <div>
            <div role="heading" aria-level={1} className="rechead__name">{org.name}</div>
            <div className="rechead__meta">
              <RelationshipBadge status={org.relationship_status} />
              <span className="muted" style={{ fontSize: 'var(--text-sm)' }}>
                {labelOf(DONOR_TYPES, org.donor_type)}
              </span>
              <span className="faint" style={{ fontSize: 'var(--text-sm)' }}>{ownerName}</span>
              {org.confidential ? <Badge tone="outline">Confidential</Badge> : null}
              {org.website_domain ? (
                <a
                  href={`https://${org.website_domain}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="row"
                  style={{ gap: 4, fontSize: 'var(--text-sm)' }}
                >
                  {org.website_domain} <ExternalLink size={13} />
                </a>
              ) : null}
            </div>
          </div>
          <Button variant="secondary" iconLeft={<Pencil size={15} />} data-write onClick={() => setEditOpen(true)}>
            Edit
          </Button>
        </div>

        <div className="kpirow kpirow--compact">
          <div className="kpi kpi--compact">
            <div className="kpi__label">Open pipeline</div>
            <div className="kpi__value tn-num">
              {summary ? formatMoney(summary.openPipeline) : <Skeleton height={20} width={90} />}
            </div>
          </div>
          <div className="kpi kpi--compact">
            <div className="kpi__label">Secured</div>
            <div className="kpi__value tn-num">
              {summary ? formatMoney(summary.secured) : <Skeleton height={20} width={90} />}
            </div>
          </div>
          <div className="kpi kpi--compact">
            <div className="kpi__label">Contacts</div>
            <div className="kpi__value tn-num">
              {summary ? summary.contacts : <Skeleton height={20} width={40} />}
            </div>
          </div>
        </div>
      </header>

      <nav className="tabs" aria-label="Company sections">
        {TABS.map((t) => (
          <button
            key={t.key}
            className="tab"
            data-active={tab === t.key}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'overview' ? <AccountOverview key={org.id} org={org} ownerName={ownerName} /> : null}
      {tab === 'overview' ? (
        /* Anyone but an observer can delete a company once it has no deals or grants. */
        <div className="row" style={{ justifyContent: 'flex-start', marginTop: 'var(--space-4)' }} data-write>
          <DeleteRecord table="fr_organisations" id={org.id} label="Delete company" onDeleted={() => void navigate({ to: '/organisations' })} />
        </div>
      ) : null}

      {tab === 'contacts' ? <OrgContacts organisationId={org.id} orgName={org.name} /> : null}
      {tab === 'opportunities' ? <OrgDealsAndGrants organisationId={org.id} /> : null}
      {tab === 'documents' ? <CompanyDocuments organisationId={org.id} /> : null}
      {tab === 'activity' ? <ActivityFeed parentType="organisation" parentId={org.id} /> : null}
      {tab === 'news' ? <OrgNewsTab organisationId={org.id} /> : null}

      <OrganisationForm
        open={editOpen}
        organisation={org}
        onClose={() => setEditOpen(false)}
        onSaved={(next) => setOrg(next)}
        onDeleted={() => void navigate({ to: '/organisations' })}
      />
    </div>
  )
}

/* ---------- Contacts tab ---------- */

function OrgContacts({ organisationId, orgName }: { organisationId: string; orgName: string }) {
  const [rows, setRows] = useState<Contact[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Contact | null>(null)

  const load = useCallback(async () => {
    setRows(null)
    setError(null)
    const { data, error: err } = await supabase
      .from('fr_contacts')
      .select('*')
      .eq('organisation_id', organisationId)
      .is('deleted_at', null)
      .order('is_primary', { ascending: false })
      .order('full_name')
    if (err) { setError(err.message); setRows([]); return }
    setRows((data ?? []) as Contact[])
  }, [organisationId])

  useEffect(() => { void load() }, [load])

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button
          size="sm"
          iconLeft={<Plus size={14} />}
          data-write onClick={() => { setEditing(null); setFormOpen(true) }}
        >
          Add contact
        </Button>
      </div>

      {error ? (
        <div className="card">
          <EmptyState title="Could not load contacts" body={error} />
        </div>
      ) : rows === null ? (
        <TableSkeleton rows={4} cols={4} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No contacts yet"
            body={`Add the people you deal with at ${orgName}.`}
            action={
              <Button iconLeft={<Plus size={15} />} data-write onClick={() => { setEditing(null); setFormOpen(true) }}>
                Add contact
              </Button>
            }
          />
        </div>
      ) : (
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Designation</th>
                <th style={{ width: '170px' }}>Seniority</th>
                <th style={{ width: '220px' }}>Email</th>
                <th style={{ width: '140px' }}>Phone</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr
                  key={c.id}
                  className="is-clickable"
                  onClick={() => { setEditing(c); setFormOpen(true) }}
                >
                  <td>
                    <Link
                      to="/contacts"
                      search={{ contact: c.id }}
                      className="celllink"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {c.full_name}
                    </Link>
                    {c.is_primary ? <> <Badge tone="brown">Primary</Badge></> : null}
                  </td>
                  <td className="muted">{c.designation ?? '—'}</td>
                  <td>{labelOf(SENIORITIES, c.seniority)}</td>
                  <td className="muted">{c.email ?? '—'}</td>
                  <td className="muted tn-num">{c.phone ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ContactForm
        open={formOpen}
        contact={editing}
        lockedOrganisationId={organisationId}
        onClose={() => setFormOpen(false)}
        onSaved={(saved, isNew) => {
          setRows((prev) => (isNew
            ? [...(prev ?? []), saved]
            : (prev ?? []).map((r) => (r.id === saved.id ? saved : r))))
        }}
        onDeleted={(deletedId) => setRows((prev) => (prev ?? []).filter((r) => r.id !== deletedId))}
      />
    </div>
  )
}

/* ---------- Deals & grants tab ---------- */

type OrgDeal = {
  id: string
  name: string
  amount_inr: number | null
  expected_close_date: string | null
  owner_user_id: string
  /** The owner shown: a person in the tool or a former owner's name. */
  owner_name: string | null
  fr_pipeline_stages: { label: string; terminal_type: string | null; sort_order: number | null } | null
}

type OrgGrant = {
  id: string
  opportunity_id: string | null
  agreement_number: string | null
  total_value_inr: number
  start_date: string
  end_date: string
  status: string
  owner_user_id: string
  owner_name: string | null
  fr_tranches: Array<{ fr_remittances: Array<{ amount_inr: number; confirmed_by_finance: boolean }> }>
}

/** One line per deal (and per grant with no deal), with where it is in its life. */
type Line = {
  key: string
  name: string
  to: { kind: 'deal'; id: string } | { kind: 'grant'; id: string }
  /** An open deal's status is its stage, drawn in the stage's own colour. */
  status: { label: string; tone: 'brown' | 'green' | 'amber' | 'red' | 'outline'; stage?: boolean }
  amount: number | null
  received: { got: number; pct: number } | null
  when: string
  owner: string
  rank: number
}

function OrgDealsAndGrants({ organisationId }: { organisationId: string }) {
  const navigate = useNavigate()
  const { employees } = useEmployees()
  const [lines, setLines] = useState<Line[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLines(null)
    setError(null)
    const [deals, grants] = await Promise.all([
      supabase.from('fr_opportunities')
        .select('id, name, amount_inr, expected_close_date, owner_user_id, owner_name, fr_pipeline_stages(label, terminal_type, sort_order)')
        .eq('organisation_id', organisationId).is('deleted_at', null)
        .order('expected_close_date', { ascending: false }),
      supabase.from('fr_grants')
        .select('id, opportunity_id, agreement_number, total_value_inr, start_date, end_date, status, owner_user_id, owner_name, '
          + 'fr_tranches(fr_remittances(amount_inr, confirmed_by_finance))')
        .is('fr_tranches.fr_remittances.deleted_at', null)
        .eq('organisation_id', organisationId).is('deleted_at', null),
    ])
    const err = deals.error ?? grants.error
    if (err) { setError(err.message); setLines([]); return }

    const person = (id: string, name: string | null) => name || employees.find((e) => e.id === id)?.name || '—'
    const grantList = (grants.data ?? []) as unknown as OrgGrant[]
    const grantOf = new Map(grantList.filter((g) => g.opportunity_id).map((g) => [g.opportunity_id as string, g]))
    const receivedOf = (g: OrgGrant) => {
      const got = (g.fr_tranches ?? []).reduce((sum, t) => sum + (t.fr_remittances ?? [])
        .filter((r) => r.confirmed_by_finance).reduce((s, r) => s + Number(r.amount_inr ?? 0), 0), 0)
      return { got, pct: collectionPct(got, Number(g.total_value_inr ?? 0)) }
    }
    const grantLine = (g: OrgGrant, name: string, to: Line['to']): Line => ({
      key: `g:${g.id}`,
      name,
      to,
      status: g.status === 'active'
        ? { label: 'Won · grant active', tone: 'green' }
        : { label: `Won · grant ${labelOf(GRANT_STATUSES, g.status).toLowerCase()}`, tone: 'outline' },
      amount: Number(g.total_value_inr ?? 0),
      received: receivedOf(g),
      when: `${formatDate(g.start_date)} – ${formatDate(g.end_date)}`,
      owner: person(g.owner_user_id, g.owner_name),
      rank: g.status === 'active' ? 1 : 3,
    })

    const out: Line[] = []
    for (const d of (deals.data ?? []) as unknown as OrgDeal[]) {
      const terminal = d.fr_pipeline_stages?.terminal_type
      const g = grantOf.get(d.id)
      if (g) { out.push(grantLine(g, d.name, { kind: 'deal', id: d.id })); continue }
      out.push({
        key: `d:${d.id}`,
        name: d.name,
        to: { kind: 'deal', id: d.id },
        status: terminal === 'won' ? { label: 'Won · no grant yet', tone: 'amber' }
          : terminal === 'lost' ? { label: 'Lost', tone: 'red' }
          : { label: d.fr_pipeline_stages?.label ?? 'Open', tone: 'brown', stage: !!d.fr_pipeline_stages?.label },
        amount: d.amount_inr,
        received: null,
        when: d.expected_close_date ? `Close ${formatDate(d.expected_close_date)}` : '—',
        owner: person(d.owner_user_id, d.owner_name),
        rank: terminal === 'won' ? 2 : terminal === 'lost' ? 4 : 0,
      })
    }
    // Grants with no deal behind them (signed before the tool).
    for (const g of grantList.filter((x) => !x.opportunity_id)) {
      out.push(grantLine(g, g.agreement_number ?? 'Grant', { kind: 'grant', id: g.id }))
    }
    // Open deals first, then live grants, then the rest.
    setLines(out.map((l, i) => ({ l, i })).sort((a, b) => a.l.rank - b.l.rank || a.i - b.i).map((x) => x.l))
  }, [organisationId, employees])

  useEffect(() => { void load() }, [load])

  const open = (l: Line) => (l.to.kind === 'deal'
    ? navigate({ to: '/opportunities/$id', params: { id: l.to.id } })
    : navigate({ to: '/grants/$id', params: { id: l.to.id } }))

  if (error) return <div className="card"><EmptyState title="Could not load deals and grants" body={error} /></div>
  if (lines === null) return <TableSkeleton rows={4} cols={6} />
  if (lines.length === 0) {
    return (
      <div className="card">
        <EmptyState
          title="No deals yet"
          body="Deals with this donor appear here once one is added."
          action={<Button variant="secondary" onClick={() => navigate({ to: '/opportunities' })}>Go to deals</Button>}
        />
      </div>
    )
  }

  return (
    <div className="tablewrap">
      <table className="table">
        <thead>
          <tr>
            <th>Deal</th>
            <th style={{ width: '190px' }}>Status</th>
            <th style={{ width: '110px' }}>Amount</th>
            <th style={{ width: '150px' }}>Received</th>
            <th style={{ width: '186px' }}>Close or term</th>
            <th style={{ width: '132px' }}>Owner</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key} className="is-clickable" onClick={() => void open(l)}>
              <td>
                <button type="button" className="celllink" onClick={(e) => { e.stopPropagation(); void open(l) }}>
                  {l.name}
                </button>
              </td>
              <td>{l.status.stage ? <StageBadge label={l.status.label} /> : <Badge tone={l.status.tone}>{l.status.label}</Badge>}</td>
              <td className="tn-num">{formatMoney(l.amount)}</td>
              <td>
                {l.received ? (
                  <>
                    <div className="progress" aria-hidden="true"><span style={{ width: `${l.received.pct}%` }} /></div>
                    <span className="tn-num muted" style={{ fontSize: 'var(--text-sm)' }}>
                      {formatMoney(l.received.got)} · {Math.round(l.received.pct)}%
                    </span>
                  </>
                ) : <span className="faint">—</span>}
              </td>
              <td className="tn-num muted" style={{ whiteSpace: 'nowrap' }}>{l.when}</td>
              <td className="muted">{l.owner}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
