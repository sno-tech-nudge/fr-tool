import type { CSSProperties } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { Plus, Trash2 } from 'lucide-react'
import { widthOf, type Block, type ReportFormat } from './reportTypes'

/** How tall each kind of element is drawn in a page outline, as a share of the page. */
const OUTLINE_H: Record<Block['kind'], number> = { title: 9, text: 16, image: 30, graph: 38 }

/**
 * Every page of the report as a small outline along the bottom: click one to
 * go to it, hover it to delete it, drop an element on it to move it there.
 */
export function PageStrip({
  count, current, format, blocks, expanded, onGo, onAdd, onDelete,
}: {
  count: number
  /** Full size while something is being dragged, so it can be dropped on a page. */
  expanded: boolean
  current: number
  format: ReportFormat
  blocks: Block[]
  onGo: (page: number) => void
  onAdd: () => void
  onDelete: (page: number) => void
}) {
  return (
    // Slim and fixed at the bottom; grows to full size on hover (or while dragging).
    <div className="rbstrip" data-expanded={expanded}>
      <div className="rbstrip__inner" aria-label="Pages">
      {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
        <Thumb key={n} n={n} current={n === current} format={format} canDelete={count > 1}
          blocks={blocks.filter((b) => b.page === n)} onGo={onGo} onDelete={onDelete} />
      ))}
      <div className="rbthumb rbthumb--add" data-format={format}>
        <button type="button" className="rbthumb__page" aria-label="New page" title="New page" onClick={onAdd}>
          <Plus size={16} />
        </button>
        <span className="rbthumb__num">&nbsp;</span>
      </div>
      </div>
    </div>
  )
}

function Thumb({
  n, current, format, blocks, canDelete, onGo, onDelete,
}: {
  n: number
  current: boolean
  format: ReportFormat
  blocks: Block[]
  canDelete: boolean
  onGo: (page: number) => void
  onDelete: (page: number) => void
}) {
  const drop = useDroppable({ id: `p:${n}` })
  return (
    <div ref={drop.setNodeRef} className="rbthumb" data-format={format} data-current={current} data-over={drop.isOver}>
      <button type="button" className="rbthumb__page" aria-label={`Page ${n}`} aria-current={current ? 'page' : undefined} onClick={() => onGo(n)}>
        <span className="rbthumb__sheet">
          {blocks.map((b) => (
            <span key={b.id} className="rbthumb__el" data-kind={b.kind}
              style={{ '--w': widthOf(b), height: `${b.layout?.h ? Math.min(90, b.layout.h / (format === 'slides' ? 5.6 : 11)) : OUTLINE_H[b.kind]}%` } as CSSProperties} />
          ))}
        </span>
      </button>
      <span className="rbthumb__num">{n}</span>
      {canDelete ? (
        <button type="button" className="rbthumb__delete" aria-label={`Delete page ${n}`} title={`Delete page ${n}`} onClick={() => onDelete(n)}>
          <Trash2 size={12} />
        </button>
      ) : null}
    </div>
  )
}
