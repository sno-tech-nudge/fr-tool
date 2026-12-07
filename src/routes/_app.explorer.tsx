// Explorer (TEST — removable, see sql/phase6/explorer_drop.sql)
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, ExternalLink, RefreshCw, X } from 'lucide-react'
import { useAccess } from '../lib/accessContext'
import { Badge, Button, DetailList, EmptyState, SearchInput, Skeleton, TableSkeleton, useToast } from '../components/ui'
import { formatDate } from '../lib/format'
import {
  linkedinSearch, recentLookups, searchOwn, searchWikidata, siteLabel, streamPeople,
  type Candidate, type ExplorerFacts, type ExplorerPerson, type RecentLookup,
} from '../lib/explorer'

export const Route = createFileRoute('/_app/explorer')({ component: Explorer })

type Picked = { name: string; website: string | null; description: string | null; wikidataId: string | null }
type LooseNavigate = (o: { to: string; search: (p: Record<string, unknown>) => Record<string, unknown>; replace?: boolean }) => void
type Status = 'idle' | 'searching' | 'done' | 'error'

const ext = { target: '_blank', rel: 'noopener noreferrer' } as const
/** Companies shown under the search box; the rest are in All history. */
const RECENT = 10

/** One saved search: the whole row opens it. */
function HistoryRow({ r, onOpen }: { r: RecentLookup; onOpen: () => void }) {
  return (
    <button type="button" className="recentlist__row" onClick={onOpen}>
      <span className="recentlist__name">{r.name}</span>
      <span className="muted tn-num">
        {r.people} {r.people === 1 ? 'person' : 'people'} · {formatDate(r.searchedAt)}
      </span>
    </button>
  )
}

function Explorer() {
  const access = useAccess()
  if (access.erpRole !== 'super_admin') {
    return (
      <div className="page">
        <EmptyState title="Explorer is not open yet" body="Ask a super admin if you need it." />
      </div>
    )
  }
  return <ExplorerPage />
}

function ExplorerPage() {
  const toast = useToast()
  const navigate = useNavigate() as unknown as LooseNavigate
  const search = useRouterState({ select: (s) => s.location.search }) as Record<string, unknown>
  const param = (k: string) => (typeof search[k] === 'string' && search[k] ? String(search[k]) : null)

  // The picked company lives in the URL, so a lookup can be shared or reopened.
  const picked: Picked | null = useMemo(() => {
    const name = param('name')
    return name ? { name, website: param('site'), description: param('desc'), wikidataId: param('wd') } : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  const [text, setText] = useState(picked?.name ?? '')
  const [suggestions, setSuggestions] = useState<Candidate[] | null>(null)
  const [facts, setFacts] = useState<ExplorerFacts | null>(null)
  const [people, setPeople] = useState<ExplorerPerson[]>([])
  const [status, setStatus] = useState<Status>('idle')
  const [searchedAt, setSearchedAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const running = useRef<AbortController | null>(null)
  const [recent, setRecent] = useState<RecentLookup[] | null>(null)
  const [history, setHistory] = useState<RecentLookup[] | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)

  const typing = text.trim().length >= 2 && text.trim() !== picked?.name

  // Leaving a company (Back, or the Explorer link in the menu) empties the
  // search box, so the page returns to the box and the recent searches.
  useEffect(() => {
    if (!picked) setText('')
  }, [picked?.name])

  // ---- companies already searched, shown while nothing is picked ----
  useEffect(() => {
    if (picked) return
    let active = true
    void recentLookups(RECENT + 1).then((r) => { if (active) setRecent(r) })
    return () => { active = false }
  }, [picked])

  // ---- suggestions while typing ----
  useEffect(() => {
    if (!typing) { setSuggestions(null); return }
    let active = true
    setSuggestions(null)
    const t = setTimeout(() => {
      void Promise.all([searchOwn(text), searchWikidata(text).catch(() => [])]).then(([own, wd]) => {
        if (!active) return
        // A company in the tool hides its Wikidata twin.
        const ownNames = new Set(own.map((o) => o.name.toLowerCase()))
        setSuggestions([...own, ...wd.filter((w) => !ownNames.has(w.name.toLowerCase()))])
      })
    }, 300)
    return () => { active = false; clearTimeout(t) }
  }, [text, typing])

  // ---- people for the picked company, shown as they arrive ----
  async function load(p: Picked, refresh: boolean) {
    running.current?.abort()
    const ctrl = new AbortController()
    running.current = ctrl
    setStatus('searching')
    setError(null)
    setFacts(null)
    setPeople([])
    setSearchedAt(null)
    try {
      await streamPeople(p, refresh, (e) => {
        if (ctrl.signal.aborted) return
        if (e.type === 'facts') setFacts(e.facts)
        else if (e.type === 'person') setPeople((list) => [...list, e.person].sort((a, b) => a.i - b.i))
        else if (e.type === 'done') { setSearchedAt(e.searched_at); setStatus('done') }
        else if (e.type === 'error') { setError(e.error); setStatus('error'); toast.error(e.error) }
      }, ctrl.signal)
      // A stream that ends without saying done or error was cut off.
      if (!ctrl.signal.aborted) setStatus((s) => (s === 'searching' ? 'error' : s))
    } catch (e) {
      if (ctrl.signal.aborted) return
      const msg = e instanceof Error ? e.message : 'The search failed.'
      setError(msg)
      setStatus('error')
      toast.error(msg)
    }
  }
  useEffect(() => {
    if (picked) void load(picked, false)
    else { running.current?.abort(); setStatus('idle') }
    return () => running.current?.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked?.name, picked?.website])

  function pick(c: { name: string; website: string | null; description: string | null; wikidataId: string | null }) {
    setText(c.name)
    navigate({
      to: '.',
      search: () => ({
        name: c.name,
        site: c.website || undefined,
        desc: c.description || undefined,
        wd: c.wikidataId || undefined,
      }),
      replace: true,
    })
  }

  type Fact = { label: string; value: React.ReactNode } | null
  const factItems = facts ? ([
    facts.foundation ? { label: 'CSR foundation', value: facts.foundation } : null,
    facts.focus.length ? { label: 'Focus areas', value: facts.focus.join(', ') } : null,
    facts.csr_url ? { label: 'CSR page', value: <a href={facts.csr_url} {...ext}>{siteLabel(facts.csr_url)}</a> } : null,
  ] as Fact[]).filter((x): x is NonNullable<Fact> => !!x) : []

  const searching = status === 'searching'

  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">Explorer</h1>
      </div>

      <section className="card stack">
        <SearchInput value={text} onChange={setText} placeholder="Search a company" />
        {typing ? (
          suggestions === null ? <TableSkeleton rows={3} cols={2} /> : (
            <div className="tablewrap">
              <table className="table">
                <tbody>
                  {suggestions.map((c) => (
                    <tr key={c.key}>
                      <td>
                        <button type="button" className="celllink" onClick={() => pick(c)}>{c.name}</button>
                      </td>
                      <td className="muted">
                        {c.organisationId
                          ? <><Badge tone="outline">In the tool</Badge>{c.owner ? ` ${c.owner}` : ''}</>
                          : c.description}
                      </td>
                      <td className="muted">{siteLabel(c.website)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={3}>
                      <button
                        type="button"
                        className="celllink"
                        onClick={() => pick({ name: text.trim(), website: null, description: null, wikidataId: null })}
                      >
                        Search for “{text.trim()}”
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </section>

      {!picked && !typing && recent?.length ? (
        <section className="card stack">
          <div className="recentlist__head">
            <div className="tn-micro">Recent searches</div>
            {recent.length > RECENT ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setHistoryOpen(true)
                  void recentLookups(1000).then(setHistory)
                }}
              >
                All history
              </Button>
            ) : null}
          </div>
          <div className="recentlist">
            {recent.slice(0, RECENT).map((r) => <HistoryRow key={r.key} r={r} onOpen={() => pick(r)} />)}
          </div>
        </section>
      ) : null}

      {picked && !typing ? (
        <section className="card stack">
          <Link to="/explorer" className="backlink" style={{ alignSelf: 'flex-start' }}>
            <ArrowLeft size={14} /> Back
          </Link>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <div role="heading" aria-level={2} style={{ fontSize: '1.15rem', fontWeight: 500, color: 'var(--text)' }}>
              {picked.name}
            </div>
            {picked.website ? (
              <a href={picked.website} {...ext} className="muted">
                {siteLabel(picked.website)} <ExternalLink size={12} />
              </a>
            ) : null}
            <span className="muted" style={{ marginLeft: 'auto' }}>
              {searching ? 'Searching the web' : searchedAt ? `Found ${formatDate(searchedAt)}` : ''}
            </span>
            <Button
              variant="ghost"
              size="sm"
              iconLeft={<RefreshCw size={14} />}
              disabled={searching}
              onClick={() => void load(picked, true)}
            >
              Refresh
            </Button>
          </div>
          {picked.description ? <div className="muted">{picked.description}</div> : null}

          {factItems.length ? <DetailList items={factItems} /> : null}

          {status === 'error' && people.length === 0 ? (
            <EmptyState title="The search did not finish" body={error ?? 'Try again.'} />
          ) : status === 'done' && people.length === 0 ? (
            <EmptyState title="No CSR people found" />
          ) : people.length === 0 ? (
            <TableSkeleton rows={5} cols={4} />
          ) : (
            <div className="tablewrap">
              <table className="table">
                <thead>
                  <tr><th>Name</th><th>Role</th><th>LinkedIn</th><th>Found in</th></tr>
                </thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.name}>
                      <td style={{ fontWeight: 500 }}>{p.name}</td>
                      <td>{p.role ?? <span className="faint">—</span>}</td>
                      <td><a href={linkedinSearch(p.name, picked.name)} {...ext}>Search</a></td>
                      <td className="muted">
                        {p.source_url && p.source_checked
                          ? <a href={p.source_url} {...ext}>{siteLabel(p.source_url)}</a>
                          : siteLabel(p.source_url) || '—'}
                        {p.year ? <span className="tn-num">{` · ${p.year}`}</span> : null}
                      </td>
                    </tr>
                  ))}
                  {searching ? (
                    <tr><td colSpan={4}><Skeleton width="40%" /></td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {historyOpen ? (
        <div className="scrim" role="presentation" onClick={() => setHistoryOpen(false)}>
          <div
            className="dialog dialog--tall"
            role="dialog"
            aria-modal="true"
            aria-label="All history"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Escape') setHistoryOpen(false) }}
          >
            <div className="recentlist__head">
              <p className="dialog__title" style={{ margin: 0 }}>All history</p>
              <Button variant="ghost" size="sm" aria-label="Close" autoFocus onClick={() => setHistoryOpen(false)}>
                <X size={16} />
              </Button>
            </div>
            <div className="recentlist recentlist--scroll">
              {history === null ? <TableSkeleton rows={6} cols={2} /> : history.map((r) => (
                <HistoryRow key={r.key} r={r} onOpen={() => { setHistoryOpen(false); pick(r) }} />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
