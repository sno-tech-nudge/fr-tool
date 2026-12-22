import { useEffect, useState } from 'react'
import { Link, Navigate, createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Button, EmptyState, Skeleton } from '../components/ui'
import { ActivityFeed } from '../components/ActivityFeed'
import { GRANT_TABS, GrantPanel, type GrantSection } from '../components/grants/GrantPanel'

export const Route = createFileRoute('/_app/grants/$id')({ component: GrantDetail })

type Tab = GrantSection | 'activity'
const TABS: Array<{ key: Tab; label: string }> = [...GRANT_TABS, { key: 'activity', label: 'Activity' }]

/** Old tab names in links (mentions, notifications) still open the right section. */
const LEGACY_TAB: Record<string, Tab> = { overview: 'grant', compliance: 'reports' }

type GrantHead = {
  id: string
  opportunity_id: string | null
  fr_organisations: { id: string; name: string } | null
}

/**
 * A grant that came from a won deal lives on that deal's page, under its
 * grant tabs, so this page sends you there. Only a grant with no deal behind
 * it (signed before the tool, or money that simply arrived) is shown here.
 */
function GrantDetail() {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const [head, setHead] = useState<GrantHead | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tabParam = useRouterState({ select: (s) => (s.location.search as Record<string, unknown>).tab })
  const asked = typeof tabParam === 'string' ? (LEGACY_TAB[tabParam] ?? tabParam) : 'grant'
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.key === asked) ? (asked as Tab) : 'grant')

  useEffect(() => {
    let active = true
    void supabase.from('fr_grants').select('id, opportunity_id, fr_organisations(id, name)')
      .eq('id', id).is('deleted_at', null).maybeSingle()
      .then(({ data, error: err }) => {
        if (!active) return
        if (err) setError(err.message)
        else if (!data) setError('not-found')
        else setHead(data as unknown as GrantHead)
      })
    return () => { active = false }
  }, [id])

  if (error) {
    return (
      <div className="page">
        <Link to="/grants" className="backlink"><ArrowLeft size={14} /> Grants</Link>
        <div className="card">
          <EmptyState
            title={error === 'not-found' ? 'Grant not found' : 'Could not load this grant'}
            body={error === 'not-found' ? 'It may have been deleted, or it is confidential and owned by someone else.' : error}
            action={<Button variant="secondary" onClick={() => window.location.reload()}>Retry</Button>}
          />
        </div>
      </div>
    )
  }
  if (!head) {
    return (
      <div className="page stack">
        <Skeleton height={14} width={120} />
        <Skeleton height={28} width="35%" />
        <Skeleton height={160} />
      </div>
    )
  }

  // A grant from a deal is shown on the deal's page.
  if (head.opportunity_id) {
    return <Navigate to="/opportunities/$id" params={{ id: head.opportunity_id }} search={{ tab }} replace />
  }

  return (
    <div className="page">
      <Link to="/grants" className="backlink"><ArrowLeft size={14} /> Grants</Link>
      <header className="rechead">
        <div role="heading" aria-level={1} className="rechead__name">
          {head.fr_organisations ? (
            <Link to="/organisations/$id" params={{ id: head.fr_organisations.id }} className="celllink">
              {head.fr_organisations.name}
            </Link>
          ) : 'Unlinked grant'}
        </div>
      </header>

      <nav className="tabs" aria-label="Grant sections">
        {TABS.map((t) => (
          <button key={t.key} className="tab" data-active={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'activity'
        ? <ActivityFeed parentType="grant" parentId={head.id} />
        : <GrantPanel grantId={head.id} section={tab} onDeleted={() => void navigate({ to: '/grants' })} />}
    </div>
  )
}
