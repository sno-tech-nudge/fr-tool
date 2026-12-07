import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Mail, MoreVertical, NotebookPen, Tag, Trash2, UserRound } from 'lucide-react'

export type RowAction = 'owner' | 'tags' | 'notes' | 'delete'

/**
 * The ⋮ at the end of a contact row. The menu is drawn on top of the page
 * (not inside the table, whose scroll box would clip it) and closes on a
 * click elsewhere, Escape or scrolling.
 */
export function ContactRowMenu({
  name, email, onAction,
}: {
  name: string
  email: string | null
  onAction: (action: RowAction) => void
}) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!pos) return
    const close = () => setPos(null)
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [pos])

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (pos) { setPos(null); return }
    const r = button.current!.getBoundingClientRect()
    setPos({ top: r.bottom + 4, right: window.innerWidth - r.right })
  }
  const pick = (action: RowAction) => (e: React.MouseEvent) => {
    e.stopPropagation()
    setPos(null)
    onAction(action)
  }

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
          className="exportmenu__panel rowmenu__panel"
          style={{ top: pos.top, right: pos.right }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" className="exportmenu__item" onClick={pick('owner')}>
            <UserRound size={15} /> Change owner
          </button>
          <button type="button" className="exportmenu__item" onClick={pick('tags')}>
            <Tag size={15} /> Add tags
          </button>
          <button type="button" className="exportmenu__item" onClick={pick('notes')}>
            <NotebookPen size={15} /> Add note
          </button>
          {email ? (
            <a className="exportmenu__item" href={`mailto:${email}`} onClick={() => setPos(null)}>
              <Mail size={15} /> Send email
            </a>
          ) : (
            <button type="button" className="exportmenu__item" disabled title="No email on this contact">
              <Mail size={15} /> Send email
            </button>
          )}
          <button type="button" className="exportmenu__item rowmenu__danger" onClick={pick('delete')}>
            <Trash2 size={15} /> Delete
          </button>
        </div>,
        document.body,
      ) : null}
    </>
  )
}
