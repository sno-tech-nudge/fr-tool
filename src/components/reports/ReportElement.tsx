import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { GripVertical, Trash2 } from 'lucide-react'
import { GraphBlock } from './graphs'
import { WIDTH_LABEL, snapWidth, type Block, type BlockLayout } from './reportTypes'

/**
 * One element on a report page. Elements stack one under another (drag the
 * handle to reorder, or onto a page below to move it there); each can be made
 * narrower, so two or more sit side by side, or given a fixed height.
 */
export function ReportElement({
  block, selected, imageUrl, scale, onSelect, onPatch, onRemove,
}: {
  block: Block
  selected: boolean
  /** How much the page is shrunk on screen; pointer movement is divided by it. */
  scale: number
  imageUrl?: string
  onSelect: () => void
  onPatch: (patch: Partial<Block>, wait?: number) => void
  onRemove: () => void
}) {
  const drag = useDraggable({ id: block.id })
  const drop = useDroppable({ id: `b:${block.id}` })
  const ref = useRef<HTMLDivElement | null>(null)
  const [live, setLive] = useState<BlockLayout | null>(null)
  const layout = live ?? block.layout ?? {}

  function startResize(e: React.PointerEvent, axis: 'x' | 'y' | 'xy') {
    e.preventDefault()
    e.stopPropagation()
    const el = ref.current
    const page = el?.parentElement
    if (!el || !page) return
    const startX = e.clientX
    const startY = e.clientY
    const startW = el.offsetWidth
    const startH = el.offsetHeight
    // The page's inner width (without its padding), in the page's own unshrunk pixels.
    const cs = getComputedStyle(page)
    const pageW = page.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    const next: BlockLayout = { ...layout }
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale
      const dy = (ev.clientY - startY) / scale
      if (axis !== 'y') next.w = snapWidth(((startW + dx) / pageW) * 100)
      if (axis !== 'x') next.h = Math.max(48, Math.round(startH + dy))
      setLive({ ...next })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      setLive(null)
      onPatch({ layout: next }, 0)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
  }

  const w = layout.w ?? 100
  const style = { '--w': w, height: layout.h ? `${layout.h}px` : undefined } as CSSProperties

  return (
    <div
      ref={(el) => { ref.current = el; drop.setNodeRef(el) }}
      className="rbel"
      data-kind={block.kind}
      data-selected={selected}
      data-sized={Boolean(layout.h)}
      data-dragging={drag.isDragging}
      data-over={drop.isOver && !drag.isDragging}
      style={style}
      onClick={(e) => { e.stopPropagation(); onSelect() }}
    >
      <div className="rbel__tools">
        <button ref={drag.setNodeRef} type="button" className="rbel__tool rbel__tool--grip" aria-label="Drag to move" title="Drag to move"
          {...drag.listeners} {...drag.attributes}>
          <GripVertical size={14} />
        </button>
        <button type="button" className="rbel__tool" aria-label="Delete" title="Delete"
          onClick={(e) => { e.stopPropagation(); onRemove() }}>
          <Trash2 size={14} />
        </button>
      </div>

      <div className="rbel__content"><ElementContent block={block} imageUrl={imageUrl} width={w} onPatch={onPatch} /></div>

      {selected ? (
        <>
          <span className="rbel__h rbel__h--x" onPointerDown={(e) => startResize(e, 'x')} title="Drag to change the width" />
          <span className="rbel__h rbel__h--y" onPointerDown={(e) => startResize(e, 'y')} title="Drag to change the height; double-click to fit"
            onDoubleClick={() => onPatch({ layout: { ...block.layout, h: null } }, 0)} />
          <span className="rbel__h rbel__h--xy" onPointerDown={(e) => startResize(e, 'xy')} />
        </>
      ) : null}
      {live ? <span className="rbel__size">{WIDTH_LABEL[String(w)] ?? `${w}%`} · {live.h ? `${live.h} px` : 'auto'}</span> : null}
    </div>
  )
}

/** The same element as a still picture, for the PDF export (no handles, nothing editable). */
export function StaticElement({ block, imageUrl }: { block: Block; imageUrl?: string }) {
  const w = block.layout?.w ?? 100
  const style = { '--w': w, height: block.layout?.h ? `${block.layout.h}px` : undefined } as CSSProperties
  return (
    <div className="rbel" data-kind={block.kind} data-sized={Boolean(block.layout?.h)} style={style}>
      <div className="rbel__content"><ElementContent block={block} imageUrl={imageUrl} width={w} /></div>
    </div>
  )
}

function ElementContent({
  block, imageUrl, width, onPatch,
}: {
  block: Block
  imageUrl?: string
  width: number
  onPatch?: (patch: Partial<Block>, wait?: number) => void
}) {
  if (block.kind === 'title') {
    return <Editable className="rbel__title" single value={block.title ?? ''} placeholder="Title"
      onChange={onPatch ? (v) => onPatch({ title: v }) : undefined} />
  }
  if (block.kind === 'text') {
    return (
      <>
        {/* Text boxes from the first version of the builder had their own heading. */}
        {block.title ? <Editable className="rbel__heading" single value={block.title} placeholder="Heading"
          onChange={onPatch ? (v) => onPatch({ title: v }) : undefined} /> : null}
        <Editable className="rbel__text" value={block.body ?? ''} placeholder="Type here"
          onChange={onPatch ? (v) => onPatch({ body: v }) : undefined} />
      </>
    )
  }
  if (block.kind === 'image') {
    return imageUrl
      ? <img className="rbel__img" src={imageUrl} alt={block.title ?? ''} crossOrigin="anonymous" />
      : <div className="rbel__imgwait" />
  }
  // A graph is a live picture of its dashboard card.
  return <FitGraph block={block} width={width} />
}

/**
 * Shrinks a graph just enough to show all of it across its element. Charts
 * stretch to any width, so they only get the usual smaller size when the
 * element is narrow; wide tables (pipeline movement, delayed payments) are
 * measured at their natural width and scaled down until every column fits.
 */
function FitGraph({ block, width }: { block: Block; width: number }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const base = width <= 34 ? 0.62 : width <= 50 ? 0.78 : 1
  const [zoom, setZoom] = useState(base)

  useLayoutEffect(() => {
    const o = outer.current
    const i = inner.current
    if (!o || !i) return
    const measure = () => {
      const avail = o.clientWidth
      if (!avail) return
      const before = i.style.zoom
      i.style.zoom = '1'
      const natural = i.scrollWidth
      i.style.zoom = before
      // Rounded down, so a table is never a pixel too wide.
      const next = Math.max(0.35, Math.min(base, Math.floor((avail / natural) * 1000) / 1000))
      setZoom((z) => (Math.abs(z - next) > 0.001 ? next : z))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(o)
    ro.observe(i)
    // Tables arrive after their data loads.
    const mo = new MutationObserver(measure)
    mo.observe(i, { childList: true, subtree: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [base, block.spec])

  return (
    <div className="rbgraph" ref={outer}>
      <div className="rbgraph__fit" ref={inner} style={{ zoom }}>
        <GraphBlock spec={block.spec} />
      </div>
    </div>
  )
}

/**
 * Text typed straight onto the page. The box is left alone while you type
 * (so the cursor never jumps); it only takes a new value from outside when
 * it is not being edited.
 */
function Editable({
  value, placeholder, single = false, className, onChange,
}: {
  value: string
  placeholder: string
  single?: boolean
  className: string
  onChange?: (v: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && document.activeElement !== el && el.innerText !== value) el.innerText = value
  }, [value])

  if (!onChange) return <div className={className}>{value}</div>
  return (
    <div
      ref={ref}
      className={className}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={placeholder}
      aria-multiline={!single}
      data-placeholder={placeholder}
      data-empty={!value.trim()}
      onInput={(e) => {
        const text = e.currentTarget.innerText
        e.currentTarget.dataset.empty = String(!text.trim())
        onChange(single ? text.replace(/\n/g, ' ') : text)
      }}
      onKeyDown={(e) => { if (single && e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
      onPaste={(e) => {
        // Plain text only: formatting pasted from elsewhere would not survive saving anyway.
        e.preventDefault()
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
      }}
    />
  )
}
