import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, MoreVertical } from 'lucide-react'

export type PickerOption = { value: string; label: string; hint?: string }

export type RowMenuItem = {
  label: string
  icon: React.ReactNode
  danger?: boolean
  /** A plain action. */
  onSelect?: () => void
  /**
   * Or a list that opens in place of the menu: search it, click one, done.
   * The caller saves straight away and offers Undo, so there is no Save button.
   */
  picker?: {
    placeholder: string
    options: PickerOption[]
    current?: string | null
    onPick: (option: PickerOption) => void
  }
}

/**
 * The ⋮ at the end of a table row, for any list. It is drawn on top of the
 * page (the table's scroll box would clip it) and closes on a click
 * elsewhere, Escape or scrolling the page.
 */
export function RowMenu({ name, items, onOpen, emptyNote = "Nothing you can change here" }: {
  name: string
  items: RowMenuItem[]
  /** Shown when there is nothing this person may do to the row. */
  emptyNote?: string
  /** Called as the menu opens, e.g. to check what this person may do to the row. */
  onOpen?: () => void
}) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null)
  const [picking, setPicking] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  const close = () => { setPos(null); setPicking(null); setQuery('') }

  useEffect(() => {
    if (!pos) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    // The picker's own list scrolls; only the page scrolling closes the menu.
    const onScroll = (e: Event) => { if (!panel.current?.contains(e.target as Node)) close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [pos])

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (pos) { close(); return }
    const r = button.current!.getBoundingClientRect()
    setPos({ top: r.bottom + 4, right: window.innerWidth - r.right })
    onOpen?.()
  }

  const picker = picking !== null ? items[picking]?.picker ?? null : null
  const shown = useMemo(() => {
    if (!picker) return []
    const q = query.trim().toLowerCase()
    return q ? picker.options.filter((o) => o.label.toLowerCase().includes(q)) : picker.options
  }, [picker, query])

  return (
    <>
      <button
        ref={button}
        type="button"
        className="rowmenu__btn"
        aria-label={`Actions for ${name}`}
        aria-expanded={!!pos}
        onClick={toggle}
      >
        <MoreVertical size={16} />
      </button>
      {pos ? createPortal(
        <div
          ref={panel}
          className={`exportmenu__panel rowmenu__panel${picker ? ' rowmenu__panel--picker' : ''}`}
          style={{ top: pos.top, right: pos.right }}
          onClick={(e) => e.stopPropagation()}
        >
          {picker && picking !== null ? (
            <>
              <div className="rowmenu__pickhead">
                <button type="button" className="rowmenu__back" aria-label="Back" onClick={() => { setPicking(null); setQuery('') }}>
                  <ChevronLeft size={15} />
                </button>
                {items[picking].label}
              </div>
              <input
                className="rowmenu__search"
                autoFocus
                placeholder={picker.placeholder}
                aria-label={picker.placeholder}
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && shown.length === 1) { const o = shown[0]; close(); picker.onPick(o) }
                }}
              />
              <div className="rowmenu__list" role="listbox" aria-label={items[picking].label}>
                {shown.length === 0 ? <div className="rowmenu__empty">No matches</div> : shown.map((o) => {
                  const isCurrent = picker.current != null && o.value === picker.current
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="option"
                      aria-selected={isCurrent}
                      aria-current={isCurrent || undefined}
                      className="exportmenu__item"
                      onClick={() => { close(); if (!isCurrent) picker.onPick(o) }}
                    >
                      <span>{o.label}{o.hint ? <span className="rowmenu__hint"> · {o.hint}</span> : null}</span>
                      {isCurrent ? <Check size={14} aria-hidden="true" /> : null}
                    </button>
                  )
                })}
              </div>
            </>
          ) : items.length === 0 ? (
            <div className="rowmenu__empty">{emptyNote}</div>
          ) : items.map((item, i) => (
            <button
              key={item.label}
              type="button"
              className={`exportmenu__item${item.danger ? ' rowmenu__danger' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                if (item.picker) { setPicking(i); return }
                close()
                item.onSelect?.()
              }}
            >
              {item.icon} {item.label}
            </button>
          ))}
        </div>,
        document.body,
      ) : null}
    </>
  )
}
