import { useEffect, useRef, useState } from 'react'
import { Button } from './ui'

/**
 * A note typed straight under a list row: a table row of its own whose box
 * slides open, and slides shut again on Cancel, Escape or after saving.
 * Ctrl/Cmd + Enter saves. `onSave` returns true once the note is stored.
 */
export function NoteRow({ colSpan, label, onSave, onClose }: {
  colSpan: number
  label: string
  onSave: (text: string) => Promise<boolean>
  onClose: () => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const closing = useRef(false)
  // The box is as wide as the part of the table you can see, and pinned to its
  // left edge, so Save and Cancel stay on screen when a wide table scrolls sideways.
  const cell = useRef<HTMLTableCellElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const wrap = cell.current?.closest('.tablewrap') as HTMLElement | null
    if (!wrap) return
    const fit = () => setWidth(wrap.clientWidth)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  // Open on the frame after mounting, so the slide has a start to move from.
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true))
    return () => cancelAnimationFrame(id)
  }, [])
  useEffect(() => { if (open) field.current?.focus({ preventScroll: true }) }, [open])

  function shut() {
    if (closing.current) return
    closing.current = true
    setOpen(false)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(onClose, reduce ? 0 : 230)
  }

  async function save() {
    if (!text.trim() || busy) return
    setBusy(true)
    const ok = await onSave(text.trim())
    setBusy(false)
    if (ok) shut()
  }

  return (
    <tr className="noterow" onClick={(e) => e.stopPropagation()}>
      <td colSpan={colSpan} ref={cell}>
        <div className="noterow__slide" data-open={open} style={width ? { width } : undefined}>
          <div className="noterow__clip">
            <div className="noterow__box">
              <span className="noterow__label">{label}</span>
              <textarea
                ref={field}
                className="textarea"
                rows={2}
                aria-label={label}
                placeholder="Write a note"
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { e.preventDefault(); shut() }
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save() }
                }}
              />
              <div className="noterow__actions">
                <Button size="sm" variant="ghost" onClick={shut} disabled={busy}>Cancel</Button>
                <Button size="sm" onClick={() => void save()} disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save note'}</Button>
              </div>
            </div>
          </div>
        </div>
      </td>
    </tr>
  )
}

/** Splits a typed note into the activity feed's subject (first line, short) and body (the rest). */
export function noteParts(text: string): { subject: string; body: string | null } {
  const firstLine = text.split('\n')[0].trim()
  const subject = firstLine.length > 80 ? `${firstLine.slice(0, 77).trimEnd()}…` : firstLine
  return { subject, body: subject === text ? null : text }
}
