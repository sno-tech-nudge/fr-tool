import { useEffect, useRef, useState } from 'react'
import { ArrowUpDown, Check } from 'lucide-react'

export type BoardSort = 'high' | 'low' | 'newest'

const OPTIONS: Array<{ value: BoardSort; label: string }> = [
  { value: 'high', label: 'Amount, high to low' },
  { value: 'low', label: 'Amount, low to high' },
  { value: 'newest', label: 'Newest added first' },
]

/** A sort icon in the filter row; clicking it lists how each stage is ordered. */
export function BoardSortMenu({ value, onChange }: { value: BoardSort; onChange: (next: BoardSort) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = OPTIONS.find((o) => o.value === value) ?? OPTIONS[0]
  return (
    <div className="sortmenu" ref={ref}>
      <button
        type="button"
        className="sortmenu__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Sort: ${current.label}`}
        title={`Sort: ${current.label}`}
        onClick={() => setOpen((v) => !v)}
      >
        <ArrowUpDown size={16} />
      </button>
      {open ? (
        <div className="sortmenu__panel" role="menu">
          {OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              className="sortmenu__item"
              onClick={() => { onChange(o.value); setOpen(false) }}
            >
              <span>{o.label}</span>
              {o.value === value ? <Check size={14} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
