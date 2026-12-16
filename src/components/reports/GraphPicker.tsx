import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { LeadershipDashboard } from '../dashboards/LeadershipDashboard'
import { MoneyDashboard } from '../dashboards/MoneyDashboard'
import type { DashboardFilters } from '../../routes/_app.dashboards'
import { EMPTY_FILTERS, GRAPH_GROUPS, type GraphSource, type GraphSpec } from './graphs'

/** Everyone's data, all years, HNI left out: the same starting point a new graph block gets. */
const PREVIEW_FILTERS: DashboardFilters = { ...EMPTY_FILTERS, hni: '' }

type Hover = { key: string; top: number; left: number; width: number; height: number }

/**
 * Every dashboard graph as a live, shrunk preview. Hovering a graph shows a +,
 * and clicking it adds that graph to the page. Each dashboard loads once for
 * all its graphs, as it does on the Dashboards page.
 */
export function GraphPicker({ open, onClose, onPick }: {
  open: boolean
  onClose: () => void
  onPick: (spec: GraphSpec) => void
}) {
  const [source, setSource] = useState<GraphSource>('leadership')
  const [hover, setHover] = useState<Hover | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => { setHover(null) }, [source, open])

  if (!open) return null

  const cardAt = (target: EventTarget) => (target as HTMLElement).closest<HTMLElement>('[data-widget]')

  function locate(target: EventTarget) {
    const body = bodyRef.current
    const card = cardAt(target)
    if (!body || !card) { setHover(null); return }
    const b = body.getBoundingClientRect()
    const c = card.getBoundingClientRect()
    setHover({
      key: card.dataset.widget ?? '',
      top: c.top - b.top + body.scrollTop,
      left: c.left - b.left + body.scrollLeft,
      width: c.width,
      height: c.height,
    })
  }

  return (
    <div className="scrim" role="presentation" onClick={onClose}>
      <div className="rbpicker" role="dialog" aria-modal="true" aria-label="Pick a graph" onClick={(e) => e.stopPropagation()}>
        <div className="rbpicker__head">
          <div role="heading" aria-level={2} className="rbpicker__title">Pick a graph</div>
          <nav className="tabs rbpicker__tabs" aria-label="Dashboards">
            {GRAPH_GROUPS.map((g) => (
              <button key={g.source} type="button" className="tab" data-active={source === g.source} onClick={() => setSource(g.source)}>
                {g.label}
              </button>
            ))}
          </nav>
          <button type="button" className="rbpicker__close" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>

        <div
          ref={bodyRef}
          className="rbpicker__body"
          onMouseOver={(e) => locate(e.target)}
          onMouseLeave={() => setHover(null)}
          onScroll={() => setHover(null)}
          // A click anywhere on a graph adds it; nothing inside the preview reacts.
          onClickCapture={(e) => {
            e.preventDefault()
            e.stopPropagation()
            const card = cardAt(e.target)
            if (card?.dataset.widget) onPick({ source, key: card.dataset.widget, filters: { ...EMPTY_FILTERS } })
          }}
        >
          <div className="rbpicker__stage">
            {source === 'leadership'
              ? <LeadershipDashboard filters={PREVIEW_FILTERS} />
              : <MoneyDashboard filters={PREVIEW_FILTERS} />}
          </div>
          {hover ? (
            <div className="rbpicker__hover" style={{ top: hover.top, left: hover.left, width: hover.width, height: hover.height }}>
              <span className="rbpicker__plus"><Plus size={22} /></span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
