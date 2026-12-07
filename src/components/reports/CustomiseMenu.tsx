import { useEffect, useRef, useState } from 'react'
import { LayoutGrid } from 'lucide-react'
import { Button, Checkbox } from '../ui'

export type Widget = { key: string; label: string }

/** Tick boxes for every chart and table a dashboard has. */
export function CustomiseMenu({
  widgets, hidden, onChange, onReset, label = 'Customise',
}: {
  widgets: Widget[]
  hidden: string[]
  onChange: (hidden: string[]) => void
  onReset: () => void
  /** The button's text, e.g. "Columns" on a list page. */
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = (key: string, on: boolean) =>
    onChange(on ? hidden.filter((k) => k !== key) : [...hidden, key])

  return (
    <div className="exportmenu" ref={box} data-export-skip>
      <Button variant="secondary" size="sm" iconLeft={<LayoutGrid size={14} />} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
      </Button>
      {open ? (
        <div className="exportmenu__panel customise__panel">
          {widgets.map((w) => (
            <Checkbox key={w.key} label={w.label} checked={!hidden.includes(w.key)} onChange={(v) => toggle(w.key, v)} />
          ))}
          <button type="button" className="customise__reset" onClick={onReset}>Reset to default</button>
        </div>
      ) : null}
    </div>
  )
}
